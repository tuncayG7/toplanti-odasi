import { z } from 'zod';
import { badRequest } from './errors.js';

// Doğrulama mesajları Türkçe gösterilir. (Açıkça mesaj verilen kurallar kendi mesajını korur.)
z.config({
  customError: (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        return issue.input === undefined ? 'Bu alan zorunludur.' : 'Geçersiz değer türü.';
      case 'too_small': {
        const min = Number(issue.minimum);
        if (issue.origin === 'string') return min === 1 ? 'Bu alan boş olamaz.' : `En az ${min} karakter olmalı.`;
        if (issue.origin === 'array') return `En az ${min} öğe olmalı.`;
        return `En az ${min} olmalı.`;
      }
      case 'too_big': {
        const max = Number(issue.maximum);
        if (issue.origin === 'string') return `En fazla ${max} karakter olabilir.`;
        if (issue.origin === 'array') return `En fazla ${max} öğe olabilir.`;
        return `En fazla ${max} olabilir.`;
      }
      case 'invalid_value':
        return `Şunlardan biri olmalı: ${issue.values.map(String).join(', ')}.`;
      case 'invalid_format':
        if (issue.format === 'uuid') return 'Geçerli bir kimlik değil.';
        if (issue.format === 'datetime')
          return 'Saat dilimi içeren geçerli bir tarih/saat olmalı (ör. 2030-01-10T10:00:00+03:00).';
        return undefined;
      default:
        return undefined;
    }
  },
});

export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    throw badRequest(
      'VALIDATION_ERROR',
      'Gönderilen bilgiler geçersiz.',
      result.error.issues.map((i) => ({ field: i.path.map(String).join('.'), message: i.message })),
    );
  }
  return result.data;
}

export const idParams = z.object({ id: z.string().uuid() });

/** Boş metni null'a çevirir; undefined "alanı gönderme" anlamında korunur. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === '' ? null : s))
    .nullable()
    .optional();
