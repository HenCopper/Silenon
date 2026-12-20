import { describe, expect, it } from 'vitest';
import { analyzeQuestionBankForNaming } from '../databaseAnalyzer';

describe('databaseAnalyzer prototype-key safety', () => {
  it('handles Object.prototype property names (constructor, toString, __proto__) without corrupting counts', () => {
    const rawQuestions = [
      {
        metadata: {
          role: 'constructor',
          year: 'toString',
          exam_board: '__proto__',
          exam_name: 'valueOf',
        },
      },
      {
        metadata: {
          role: 'constructor',
          year: 'toString',
          exam_board: '__proto__',
          exam_name: 'valueOf',
        },
      },
    ];

    const result = analyzeQuestionBankForNaming(rawQuestions, 'banco_proto.json', []);

    expect(result.totalQuestions).toBe(2);

    const roleField = result.fields.find((f) => f.field === 'role');
    const yearField = result.fields.find((f) => f.field === 'year');
    const boardField = result.fields.find((f) => f.field === 'exam_board');
    const examField = result.fields.find((f) => f.field === 'exam_name');

    expect(roleField).toMatchObject({ topValue: 'constructor', count: 2, percentage: 100, passed: true });
    expect(yearField).toMatchObject({ topValue: 'toString', count: 2, percentage: 100, passed: true });
    expect(boardField).toMatchObject({ topValue: '__proto__', count: 2, percentage: 100, passed: true });
    expect(examField).toMatchObject({ topValue: 'valueOf', count: 2, percentage: 100, passed: true });

    expect(roleField?.distribution['constructor']).toBe(2);
    expect(yearField?.distribution['toString']).toBe(2);
    expect(boardField?.distribution['__proto__']).toBe(2);
    expect(examField?.distribution['valueOf']).toBe(2);
    expect(Object.getPrototypeOf(boardField?.distribution)).toBeNull();
  });
});
