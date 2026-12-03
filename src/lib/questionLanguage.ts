export function resolveQuestionLanguageOption(
  raw: any,
  subjectFallback?: string,
  refCodeFallback?: string,
  folderPath?: string
): 'Inglês' | 'Espanhol' | null {
  const explicit =
    raw?.metadata?.language_option ??
    raw?.language_option ??
    raw?.opcao_lingua ??
    raw?.lingua_estrangeira;

  if (typeof explicit === 'string') {
    const norm = explicit.trim().toLowerCase();
    if (norm === 'inglês' || norm === 'ingles' || norm === 'en' || norm === 'ing') {
      return 'Inglês';
    }
    if (norm === 'espanhol' || norm === 'es' || norm === 'esp') {
      return 'Espanhol';
    }
  }

  const subjectCandidate = String(
    subjectFallback ??
      raw?.metadata?.subject ??
      raw?.subject ??
      raw?.materia ??
      raw?.disciplina ??
      ''
  ).trim();
  const subjectLower = subjectCandidate.toLowerCase();
  if (subjectCandidate === 'Inglês' || subjectLower === 'inglês' || subjectLower === 'ingles') {
    return 'Inglês';
  }
  if (subjectCandidate === 'Espanhol' || subjectLower === 'espanhol') {
    return 'Espanhol';
  }

  const refCandidate = String(
    refCodeFallback ??
      raw?.metadata?.reference_code ??
      raw?.reference_code ??
      raw?.codigo_referencia ??
      raw?.codigo ??
      raw?.code ??
      ''
  )
    .trim()
    .toUpperCase();
  if (/(?:^|[-_])(ING|INGLES|EN)(?:$|[-_])/.test(refCandidate)) {
    return 'Inglês';
  }
  if (/(?:^|[-_])(ESP|ESPANHOL|ES)(?:$|[-_])/.test(refCandidate)) {
    return 'Espanhol';
  }

  if (folderPath) {
    const folderLower = folderPath.toLowerCase();
    if (/(?:^|[/\-_])(ing|ingles|inglês|en)(?:$|[/\-_])/.test(folderLower)) {
      return 'Inglês';
    }
    if (/(?:^|[/\-_])(esp|espanhol|es)(?:$|[/\-_])/.test(folderLower)) {
      return 'Espanhol';
    }
  }

  return null;
}
