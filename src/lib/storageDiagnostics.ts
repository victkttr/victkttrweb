export interface FirebaseStorageErrorDiagnosis {
  code: string;
  httpStatus: number | null;
  userMessage: string;
}

/**
 * Normalizes a Firebase Storage bucket name, stripping accidental `gs://` prefixes
 * or trailing slashes so both SDK calls and URL allowlists remain consistent.
 */
export function normalizeStorageBucketName(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/, '');
}

function extractHttpStatusFromServerResponse(serverResponse: string): number | null {
  if (!serverResponse) return null;
  try {
    const parsed = JSON.parse(serverResponse) as { error?: { code?: unknown } };
    if (typeof parsed?.error?.code === 'number') {
      return parsed.error.code;
    }
  } catch {
    // Fall through to regex inspection
  }
  const match = serverResponse.match(/\b(400|401|403|404|412|413|429|500|502|503)\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Classifies a Firebase Storage SDK error into a safe technical code, HTTP status,
 * and actionable admin message without ever exposing auth tokens or secrets.
 */
export function classifyFirebaseStorageError(
  err: unknown,
  bucket: string
): FirebaseStorageErrorDiagnosis {
  const errObj =
    typeof err === 'object' && err !== null
      ? (err as {
          code?: unknown;
          message?: unknown;
          status_?: unknown;
          status?: unknown;
          customData?: { serverResponse?: unknown };
          serverResponse?: unknown;
        })
      : {};

  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const message = typeof errObj.message === 'string' ? errObj.message : '';
  const serverResponse =
    typeof errObj.customData?.serverResponse === 'string'
      ? errObj.customData.serverResponse
      : typeof errObj.serverResponse === 'string'
      ? errObj.serverResponse
      : '';

  const directStatus =
    typeof errObj.status_ === 'number' && errObj.status_ >= 400
      ? errObj.status_
      : typeof errObj.status === 'number' && errObj.status >= 400
      ? errObj.status
      : null;

  const httpStatus =
    directStatus ??
    extractHttpStatusFromServerResponse(serverResponse) ??
    extractHttpStatusFromServerResponse(message);

  const safeBucket = normalizeStorageBucketName(bucket) || 'não configurado';
  const mentionsNotFound = /\bnot\s+found\b/i.test(`${serverResponse} ${message}`);

  if (
    httpStatus === 404 ||
    mentionsNotFound ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/object-not-found'
  ) {
    return {
      code: code || 'storage/bucket-not-found',
      httpStatus: httpStatus ?? 404,
      userMessage: `Bucket do Firebase Storage (${safeBucket}) não encontrado (HTTP 404). Ative o Firebase Storage no Firebase Console do projeto (criando o bucket padrão) ou defina VITE_FIREBASE_STORAGE_BUCKET com um bucket existente e publique storage.rules.`,
    };
  }

  if (code === 'storage/unauthorized' || httpStatus === 403) {
    return {
      code: code || 'storage/unauthorized',
      httpStatus: httpStatus ?? 403,
      userMessage: `Permissão negada no Firebase Storage (${safeBucket}, HTTP 403). Publique o arquivo storage.rules no Firebase Console e confirme que está autenticado com a conta proprietária verificada.`,
    };
  }

  if (code === 'storage/unauthenticated' || httpStatus === 401) {
    return {
      code: code || 'storage/unauthenticated',
      httpStatus: httpStatus ?? 401,
      userMessage:
        'Sessão do Firebase Auth expirada ou ausente ao enviar para o Storage (HTTP 401). Saia e entre novamente no painel /admin.',
    };
  }

  if (code === 'storage/retry-limit-exceeded') {
    return {
      code,
      httpStatus,
      userMessage: `Tempo limite excedido ao conectar ao Firebase Storage (${safeBucket}). Verifique se o bucket está ativo no Firebase Console e se não há bloqueio de rede.`,
    };
  }

  const techTag = [code, httpStatus ? `HTTP ${httpStatus}` : ''].filter(Boolean).join(' · ');
  return {
    code: code || 'storage/unknown',
    httpStatus,
    userMessage: `Não foi possível enviar a imagem para o Firebase Storage (${safeBucket}${
      techTag ? ` · ${techTag}` : ''
    }). Verifique se o bucket está provisionado e com storage.rules publicado no Firebase Console.`,
  };
}
