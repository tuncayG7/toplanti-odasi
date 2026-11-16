import { z } from 'zod';

export const usernameSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9._-]{3,50}$/,
    'Kullanıcı adı 3-50 karakter olmalı; yalnızca harf, rakam, nokta, alt çizgi ve tire içerebilir.',
  );

export const passwordSchema = z
  .string()
  .min(8, 'Parola en az 8 karakter olmalı.')
  .max(128, 'Parola en fazla 128 karakter olabilir.');

export const roleSchema = z.enum(['admin', 'user']);
export const fullNameSchema = z.string().trim().min(1).max(100);
