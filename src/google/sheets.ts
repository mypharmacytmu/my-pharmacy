import { fetchGoogle } from './http';

type Primitive = string | number | boolean;
export type SheetValues = readonly (readonly Primitive[])[];

export interface BatchGetResult { valueRanges?: { range?: string; values?: Primitive[][] }[] }

export class SheetsClient {
  constructor(private readonly spreadsheetId: string, private readonly credential: { apiKey?: string; accessToken?: string }) {}

  private url(path: string, params: URLSearchParams) {
    if (this.credential.apiKey) params.set('key', this.credential.apiKey);
    return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.spreadsheetId)}${path}?${params}`;
  }

  private headers(json = false): Record<string, string> {
    return {
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...(this.credential.accessToken ? { authorization: `Bearer ${this.credential.accessToken}` } : {}),
    };
  }

  async batchGet(ranges: readonly string[], signal?: AbortSignal) {
    const params = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
    ranges.forEach((range) => params.append('ranges', range));
    const response = await fetchGoogle(this.url('/values:batchGet', params), { headers: this.headers() }, { signal });
    return await response.json() as BatchGetResult;
  }

  async batchUpdate(data: readonly { range: string; values: SheetValues }[], signal?: AbortSignal) {
    if (!this.credential.accessToken) throw new Error('私人試算表寫入必須使用 OAuth access token。');
    const params = new URLSearchParams();
    const response = await fetchGoogle(this.url('/values:batchUpdate', params), {
      method: 'POST', headers: this.headers(true),
      body: JSON.stringify({ valueInputOption: 'RAW', includeValuesInResponse: false, data }),
    }, { signal });
    return await response.json() as { totalUpdatedRows?: number };
  }

  async append(range: string, values: SheetValues, signal?: AbortSignal) {
    if (!this.credential.accessToken) throw new Error('私人試算表寫入必須使用 OAuth access token。');
    const params = new URLSearchParams({ valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' });
    const response = await fetchGoogle(this.url(`/values/${encodeURIComponent(range)}:append`, params), {
      method: 'POST', headers: this.headers(true), body: JSON.stringify({ values }),
    }, { signal });
    return await response.json();
  }
}

export function rowsAsRecords(values: Primitive[][] | undefined) {
  const [headers = [], ...rows] = values ?? [];
  return rows.filter((row) => row.some((cell) => cell !== '')).map((row) =>
    Object.fromEntries(headers.map((header, index) => [String(header), row[index] ?? ''])) as Record<string, Primitive>);
}

export function recordsByRange(result: BatchGetResult) {
  return new Map((result.valueRanges ?? []).map((item) => {
    const name = item.range?.match(/^(?:'([^']+)'|([^!]+))!/)?.slice(1).find(Boolean) ?? item.range ?? '';
    return [name, rowsAsRecords(item.values)];
  }));
}
