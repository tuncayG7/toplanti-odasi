export type Role = 'admin' | 'user';

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
}
export interface Organization {
  id: string;
  name: string;
  timezone: string;
  maxBookingMinutes: number | null;
  panelShowTitles: boolean;
  showTitlesToEveryone: boolean;
  showOwnersToEveryone: boolean;
}
export interface AdminUser {
  id: string;
  username: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  upcomingReservations: number;
}
export interface Building {
  id: string;
  name: string;
  description: string | null;
  roomCount: number;
}
export interface Room {
  id: string;
  buildingId: string;
  buildingName: string;
  name: string;
  floorLabel: string | null;
  capacity: number;
  description: string | null;
  features: string[];
  isActive: boolean;
  panelShowTitle: boolean | null;
  panelEnabled: boolean;
  panelTokenCreatedAt: string | null;
}
export interface Closure {
  id: string;
  roomId: string;
  startsAt: string;
  endsAt: string | null;
  reason: string | null;
}
export type ReservationState = 'upcoming' | 'ongoing' | 'ended' | 'cancelled';
export interface Reservation {
  id: string;
  roomId: string;
  roomName: string;
  buildingId: string;
  buildingName: string;
  title: string | null;
  titleHidden: boolean;
  description: string | null;
  attendeeCount: number | null;
  startsAt: string;
  endsAt: string;
  status: 'active' | 'cancelled';
  state: ReservationState;
  owner: { id: string; fullName: string } | null;
  ownerHidden: boolean;
  isMine: boolean;
  isPrivate: boolean;
  permissions: { canEdit: boolean; canCancel: boolean; canEnd: boolean };
}
export interface AvailableRoom {
  id: string;
  buildingId: string;
  buildingName: string;
  name: string;
  floorLabel: string | null;
  capacity: number;
  description: string | null;
  features: string[];
  freeUntil: string | null;
}
export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; fullName: string | null; username: string | null } | null;
}
export interface ConflictItem {
  id: string;
  startsAt: string;
  endsAt: string;
  isOwn: boolean;
  title: string | null;
  ownerName: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function toApiError(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', e instanceof Error ? e.message : 'Beklenmeyen bir hata oluştu.');
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Sunucuya ulaşılamıyor. Bağlantınızı kontrol edip tekrar deneyin.');
  }
  if (res.status === 204) return undefined as T;
  let data: { error?: { code?: string; message?: string; details?: unknown } } | null = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = data?.error;
    const err = new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? 'İstek başarısız oldu.', e?.details);
    if (res.status === 401 && err.code === 'UNAUTHENTICATED') unauthorizedHandler?.();
    throw err;
  }
  return data as T;
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body);
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body);
const del = <T>(path: string) => request<T>('DELETE', path);

export interface ReservationInput {
  roomId: string;
  title: string;
  description?: string | null;
  attendeeCount?: number | null;
  isPrivate?: boolean;
  startsAt: string;
  endsAt: string;
}

export const api = {
  me: () => get<{ user: SessionUser }>('/auth/me'),
  login: (username: string, password: string) => post<{ user: SessionUser }>('/auth/login', { username, password }),
  logout: () => post<void>('/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<void>('/auth/change-password', { currentPassword, newPassword }),

  organization: () => get<{ organization: Organization }>('/organization'),
  updateOrganization: (body: Partial<Omit<Organization, 'id'>>) => patch<{ organization: Organization }>('/organization', body),

  buildings: () => get<{ buildings: Building[] }>('/buildings'),
  createBuilding: (body: { name: string; description?: string | null }) => post<{ building: Building }>('/buildings', body),
  updateBuilding: (id: string, body: { name?: string; description?: string | null }) =>
    patch<{ building: Building }>(`/buildings/${id}`, body),
  deleteBuilding: (id: string) => del<void>(`/buildings/${id}`),

  rooms: (opts: { includeInactive?: boolean; buildingId?: string } = {}) =>
    get<{ rooms: Room[] }>(`/rooms${qs({ includeInactive: opts.includeInactive ? 'true' : undefined, buildingId: opts.buildingId })}`),
  createRoom: (body: Partial<Room> & { buildingId: string; name: string; capacity: number }) => post<{ room: Room }>('/rooms', body),
  updateRoom: (id: string, body: Partial<Room>) => patch<{ room: Room }>(`/rooms/${id}`, body),
  deleteRoom: (id: string) => del<void>(`/rooms/${id}`),

  createPanelToken: (roomId: string) => post<{ token: string; createdAt: string }>(`/rooms/${roomId}/panel-token`),
  revokePanelToken: (roomId: string) => del<void>(`/rooms/${roomId}/panel-token`),

  roomClosures: (roomId: string) => get<{ closures: Closure[] }>(`/rooms/${roomId}/closures`),
  closuresInWindow: (from: string, to: string, buildingId?: string) =>
    get<{ closures: Closure[] }>(`/closures${qs({ from, to, buildingId })}`),
  createClosure: (roomId: string, body: { startsAt: string; endsAt?: string | null; reason?: string | null }) =>
    post<{ closure: Closure }>(`/rooms/${roomId}/closures`, body),
  deleteClosure: (roomId: string, closureId: string) => del<void>(`/rooms/${roomId}/closures/${closureId}`),

  reservations: (p: {
    from?: string;
    to?: string;
    when?: 'upcoming' | 'past';
    roomId?: string;
    buildingId?: string;
    mine?: boolean;
    status?: 'active' | 'cancelled' | 'all';
    limit?: number;
  }) => get<{ reservations: Reservation[] }>(`/reservations${qs({ ...p, mine: p.mine ? 'true' : undefined })}`),
  createReservation: (body: ReservationInput) => post<{ reservation: Reservation }>('/reservations', body),
  updateReservation: (id: string, body: Partial<ReservationInput>) => patch<{ reservation: Reservation }>(`/reservations/${id}`, body),
  cancelReservation: (id: string) => post<{ reservation: Reservation }>(`/reservations/${id}/cancel`),
  endReservation: (id: string) => post<{ reservation: Reservation }>(`/reservations/${id}/end`),

  availability: (p: { startsAt?: string; endsAt?: string; durationMinutes?: number; buildingId?: string; minCapacity?: number; features?: string[] }) =>
    get<{ startsAt: string; endsAt: string; rooms: AvailableRoom[] }>(
      `/availability${qs({ ...p, features: p.features?.length ? p.features.join(',') : undefined })}`,
    ),

  users: () => get<{ users: AdminUser[] }>('/users'),
  createUser: (body: { username: string; fullName: string; role: Role; password?: string }) =>
    post<{ user: AdminUser; temporaryPassword?: string }>('/users', body),
  updateUser: (id: string, body: { username?: string; fullName?: string; role?: Role; isActive?: boolean; cancelFutureReservations?: boolean }) =>
    patch<{ user: AdminUser; released: { cancelled: number; ended: number } }>(`/users/${id}`, body),
  resetPassword: (id: string, password?: string) => post<{ temporaryPassword?: string }>(`/users/${id}/reset-password`, password ? { password } : undefined),

  audit: (limit = 50, before?: string) => get<{ entries: AuditEntry[]; nextBefore: string | null }>(`/audit${qs({ limit, before })}`),
};
