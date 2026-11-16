import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, onUnauthorized, toApiError } from '../src/lib/api';

const mockFetch = (res: { status: number; body?: unknown } | Error) => {
  const fn = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return { status: res.status, ok: res.status >= 200 && res.status < 300, json: async () => res.body } as unknown as Response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
};

afterEach(() => {
  vi.unstubAllGlobals();
  onUnauthorized(null);
});

describe('API istemcisi', () => {
  it('başarılı yanıtı döner ve çerezi aynı kaynaktan gönderir', async () => {
    const f = mockFetch({ status: 200, body: { buildings: [] } });
    expect(await api.buildings()).toEqual({ buildings: [] });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/buildings');
    expect(init.credentials).toBe('same-origin');
  });

  it('JSON gövdeyi content-type ile gönderir; gövdesiz POST başlık eklemez', async () => {
    const f = mockFetch({ status: 200, body: { user: {} } });
    await api.login('ayse', 'x');
    const init = f.mock.calls[0]![1] as unknown as RequestInit;
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ username: 'ayse', password: 'x' }));
    const g = mockFetch({ status: 204 });
    await api.logout();
    expect((g.mock.calls[0]![1] as unknown as RequestInit).headers).toBeUndefined();
  });

  it('204 yanıt undefined döner', async () => {
    mockFetch({ status: 204 });
    expect(await api.logout()).toBeUndefined();
  });

  it('hata yanıtını ApiError olarak (kod, mesaj, ayrıntı) fırlatır', async () => {
    mockFetch({ status: 409, body: { error: { code: 'ROOM_UNAVAILABLE', message: 'Oda dolu.', details: [{ id: '1' }] } } });
    const err = await api.cancelReservation('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'ROOM_UNAVAILABLE', message: 'Oda dolu.', details: [{ id: '1' }] });
  });

  it('401 UNAUTHENTICATED oturum kapatma geri çağrısını tetikler; yanlış parola (INVALID_CREDENTIALS) tetiklemez', async () => {
    const cb = vi.fn();
    onUnauthorized(cb);
    mockFetch({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'Giriş gerekli' } } });
    await api.me().catch(() => undefined);
    expect(cb).toHaveBeenCalledTimes(1);
    mockFetch({ status: 401, body: { error: { code: 'INVALID_CREDENTIALS', message: 'Hatalı' } } });
    await api.login('a', 'b').catch(() => undefined);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('ağ hatası anlaşılır bir ApiError olur; JSON olmayan hata gövdesi çökertmez', async () => {
    mockFetch(new TypeError('Failed to fetch'));
    expect(await api.me().catch((e) => e)).toMatchObject({ status: 0, code: 'NETWORK' });
    const f = vi.fn(async () => ({ status: 502, ok: false, json: async () => { throw new Error('html'); } }) as unknown as Response);
    vi.stubGlobal('fetch', f);
    expect(await api.me().catch((e) => e)).toMatchObject({ status: 502, code: 'ERROR' });
  });

  it('sorgu dizesi: tanımsız/boş değerler atılır, özellikler virgülle birleşir', async () => {
    const f = mockFetch({ status: 200, body: { rooms: [] } });
    await api.availability({ durationMinutes: 60, minCapacity: 6, features: ['Ekran', 'Kamera'], buildingId: undefined });
    expect(f.mock.calls[0]![0]).toBe('/api/availability?durationMinutes=60&minCapacity=6&features=Ekran%2CKamera');
    await api.availability({});
    expect(f.mock.calls[1]![0]).toBe('/api/availability');
    await api.reservations({ when: 'upcoming', mine: true, status: 'active', limit: 100 });
    expect(f.mock.calls[2]![0]).toBe('/api/reservations?when=upcoming&mine=true&status=active&limit=100');
    await api.reservations({ from: 'a', to: 'b', mine: false });
    expect(f.mock.calls[3]![0]).toBe('/api/reservations?from=a&to=b');
  });

  it('toApiError bilinmeyen hatayı sarar', () => {
    expect(toApiError(new Error('x'))).toMatchObject({ code: 'UNKNOWN', message: 'x' });
    const e = new ApiError(400, 'X', 'm');
    expect(toApiError(e)).toBe(e);
  });
});
