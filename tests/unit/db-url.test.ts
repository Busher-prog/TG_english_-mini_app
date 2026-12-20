import { describe, expect, it } from 'vitest';
import { cleanConnectionString } from '@/server/db';

describe('cleanConnectionString', () => {
  it('drops the Supabase query string so the database name stays "postgres"', () => {
    const url = 'postgres://u:p@aws-0-eu.pooler.supabase.com:6543/postgres?sslmode=require&supa=base-pooler.x';
    expect(cleanConnectionString(url)).toBe('postgres://u:p@aws-0-eu.pooler.supabase.com:6543/postgres');
    expect(new URL(cleanConnectionString(url)).pathname).toBe('/postgres');
  });
  it('keeps a plain URL', () => {
    expect(cleanConnectionString('postgresql://postgres@localhost:5432/lumi')).toBe('postgresql://postgres@localhost:5432/lumi');
  });
});
