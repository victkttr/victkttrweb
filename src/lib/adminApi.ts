import { auth } from './firebase';

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Autenticação administrativa necessária.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function adminFetchJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(await getBearerHeader()),
  };

  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Erro HTTP ${res.status}`);
  }
  return data;
}

export async function adminUploadImage(file: File): Promise<{
  imageUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}> {
  const headers = await getBearerHeader();
  const formData = new FormData();
  formData.append('photo', file);

  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers,
    body: formData,
  });

  const data = (await res.json().catch(() => ({}))) as {
    imageUrl?: string;
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (!res.ok || !data.imageUrl || !data.fileName) {
    throw new Error(data.error || 'Falha ao enviar imagem.');
  }

  return {
    imageUrl: data.imageUrl,
    fileName: data.fileName,
    mimeType: data.mimeType || file.type,
    sizeBytes: data.sizeBytes || file.size,
  };
}
