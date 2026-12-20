/**
 * Pure Web Crypto API Vault for encrypting/decrypting AI API Keys (Gemini + Groq)
 * using an alphanumeric passphrase (8+ chars, letters + numbers) with PBKDF2 SHA-256
 * (100,000 iterations) + AES-GCM 256-bit. Legacy 4-digit PIN vaults remain decryptable.
 * Zero plaintext keys ever leave the browser.
 */

export interface EncryptedVaultBlob {
  saltB64: string;
  ivB64: string;
  cipherB64: string;
  kdfVersion?: number;
  iterations?: number;
}

export interface VaultAIKeys {
  geminiApiKey: string;
  groqApiKey: string;
}

const KDF_VERSION = 1;
const PBKDF2_ITERATIONS = 100_000;
const MIN_PBKDF2_ITERATIONS = 10_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

function getWebCrypto(): Crypto {
  const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!webCrypto || !webCrypto.subtle || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error(
      'Web Crypto API indisponível neste ambiente. Abra o app via HTTPS ou localhost para usar o cofre criptografado.'
    );
  }
  return webCrypto;
}

export function isValidFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test((pin || '').trim());
}

export function isValidVaultPassphrase(secret: string): boolean {
  const clean = (secret || '').trim();
  return clean.length >= 8 && /[a-zA-Z]/.test(clean) && /\d/.test(clean);
}

export function isValidVaultUnlockSecret(secret: string): boolean {
  return isValidVaultPassphrase(secret) || isValidFourDigitPin(secret);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesGcmKeyFromPin(
  pin: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const webCrypto = getWebCrypto();
  const safeIterations =
    Number.isInteger(iterations) &&
    iterations >= MIN_PBKDF2_ITERATIONS &&
    iterations <= MAX_PBKDF2_ITERATIONS
      ? iterations
      : PBKDF2_ITERATIONS;

  const encoder = new TextEncoder();
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    encoder.encode(pin.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: safeIterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptKeysWithPin(
  keys: VaultAIKeys,
  pin: string
): Promise<EncryptedVaultBlob> {
  const cleanPin = (pin || '').trim();
  if (!isValidVaultPassphrase(cleanPin)) {
    throw new Error('A senha do cofre deve ter ao menos 8 caracteres com letras e números.');
  }

  const geminiApiKey = (keys.geminiApiKey || '').trim();
  const groqApiKey = (keys.groqApiKey || '').trim();
  if (!geminiApiKey || !groqApiKey) {
    throw new Error('As duas chaves (Gemini e Groq) são necessárias para criptografar o cofre.');
  }

  const webCrypto = getWebCrypto();
  const salt = webCrypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = webCrypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const aesKey = await deriveAesGcmKeyFromPin(cleanPin, salt, PBKDF2_ITERATIONS);

  const encoder = new TextEncoder();
  const plaintextBytes = encoder.encode(
    JSON.stringify({
      geminiApiKey,
      groqApiKey,
    })
  );

  const cipherBuffer = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
    },
    aesKey,
    plaintextBytes
  );

  return {
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    cipherB64: bytesToBase64(new Uint8Array(cipherBuffer)),
    kdfVersion: KDF_VERSION,
    iterations: PBKDF2_ITERATIONS,
  };
}

export async function decryptKeysWithPin(
  vault: EncryptedVaultBlob,
  pin: string
): Promise<VaultAIKeys> {
  const cleanPin = (pin || '').trim();
  if (!isValidVaultUnlockSecret(cleanPin)) {
    throw new Error('Digite a senha do cofre (8+ caracteres) ou seu PIN antigo de 4 dígitos.');
  }

  if (!vault?.saltB64 || !vault?.ivB64 || !vault?.cipherB64) {
    throw new Error('Cofre criptografado inválido ou incompleto.');
  }

  const webCrypto = getWebCrypto();

  let salt: Uint8Array;
  let iv: Uint8Array;
  let cipherBytes: Uint8Array;
  try {
    salt = base64ToBytes(vault.saltB64);
    iv = base64ToBytes(vault.ivB64);
    cipherBytes = base64ToBytes(vault.cipherB64);
  } catch {
    throw new Error('Cofre criptografado está corrompido (codificação base64 inválida).');
  }

  const iterations =
    typeof vault.iterations === 'number' && Number.isInteger(vault.iterations)
      ? vault.iterations
      : PBKDF2_ITERATIONS;

  let decryptedBuffer: ArrayBuffer;
  try {
    const aesKey = await deriveAesGcmKeyFromPin(cleanPin, salt, iterations);
    decryptedBuffer = await webCrypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as unknown as BufferSource,
      },
      aesKey,
      cipherBytes as unknown as BufferSource
    );
  } catch (err: unknown) {
    const errName =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name?: unknown }).name)
        : '';
    if (errName === 'OperationError') {
      throw new Error('Senha do cofre incorreta. Verifique e tente novamente.');
    }
    throw new Error('Não foi possível descriptografar o cofre neste ambiente.');
  }

  let parsed: { geminiApiKey?: unknown; groqApiKey?: unknown };
  try {
    const decoder = new TextDecoder();
    parsed = JSON.parse(decoder.decode(decryptedBuffer));
  } catch {
    throw new Error('Dados do cofre descriptografado estão corrompidos.');
  }

  const geminiApiKey = typeof parsed?.geminiApiKey === 'string' ? parsed.geminiApiKey.trim() : '';
  const groqApiKey = typeof parsed?.groqApiKey === 'string' ? parsed.groqApiKey.trim() : '';

  if (!geminiApiKey || !groqApiKey) {
    throw new Error('Chaves descriptografadas estão vazias ou corrompidas.');
  }

  return { geminiApiKey, groqApiKey };
}
