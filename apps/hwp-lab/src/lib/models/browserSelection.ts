import { SelectionSchema, type Selection } from "./runtime/schemas";

const STORAGE_KEY = "auto-hwp:model-selection:v1";

type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type BrowserFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function readBrowserSelection(storage: BrowserStorage): Selection | undefined {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return undefined;
  try {
    const parsed = SelectionSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  storage.removeItem(STORAGE_KEY);
  return undefined;
}

export function writeBrowserSelection(storage: BrowserStorage, selection: Selection): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(SelectionSchema.parse(selection)));
}

export function clearBrowserSelection(storage: BrowserStorage): void {
  storage.removeItem(STORAGE_KEY);
}

export async function syncBrowserSelection(storage: BrowserStorage, fetcher: BrowserFetch, endpoint = "/api/models/selection"): Promise<Selection | null> {
  const selection = readBrowserSelection(storage);
  if (selection === undefined) return null;
  try {
    const response = await fetcher(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(selection),
    });
    if (!response.ok) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    const parsed = SelectionSchema.safeParse((await response.json() as { readonly selection?: unknown }).selection);
    if (!parsed.success) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    throw error;
  }
}
