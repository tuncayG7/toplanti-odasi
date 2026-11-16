/**
 * Kısmi güncelleme (PATCH) için SET parçası üretir. Yalnızca izin verilen alanlar ve yalnızca
 * undefined olmayan değerler kullanılır; değerler her zaman parametre olarak gönderilir.
 */
export function buildSet(
  patch: Record<string, unknown>,
  columns: Record<string, string>,
  firstParam = 1,
): { sets: string[]; values: unknown[] } {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columns)) {
    if (patch[key] !== undefined) {
      values.push(patch[key]);
      sets.push(`${column} = $${firstParam + values.length - 1}`);
    }
  }
  return { sets, values };
}
