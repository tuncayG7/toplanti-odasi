export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://rooms:rooms_dev@127.0.0.1:5432/rooms_test';

export const TEST_ADMIN_URL =
  process.env.TEST_ADMIN_URL ?? 'postgres://rooms:rooms_dev@127.0.0.1:5432/postgres';

export const TEST_DB_NAME = new URL(TEST_DATABASE_URL).pathname.slice(1);
