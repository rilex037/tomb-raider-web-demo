/** What the page URL asks for: ?course · ?load=<url>[,<url>…] · ?replay=<url of a lara-rec .json> */
export interface LaunchRequest { course: boolean; load: string[]; replay: string | null; }

export function parseLaunch(search: string): LaunchRequest {
  const q = new URLSearchParams(search);
  const spec = q.get('load');
  return {
    course: q.has('course'),
    load: spec ? spec.split(',').map((s) => s.trim()).filter(Boolean) : [],
    replay: q.get('replay'),
  };
}

/** fetch every url as a File named after its last path segment; failures are reported, not thrown */
export async function fetchFiles(urls: string[], onError: (url: string, message: string) => void): Promise<File[]> {
  const files: File[] = [];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      files.push(new File([await res.blob()], url.split('/').pop() ?? 'file'));
    } catch (err) { onError(url, (err as Error).message); }
  }
  return files;
}
