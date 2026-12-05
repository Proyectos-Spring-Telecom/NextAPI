import type { NextFunction, Request, Response } from 'express';

/**
 * `Cache-Control: no-store` en todas las respuestas de la API.
 *
 * Los datos dependen del usuario del token (flota, posiciones, perfil). Si el
 * navegador o un proxy los guarda, al cambiar de usuario en el mismo equipo se
 * ve lo del anterior (pasó en NextApp con el API legacy). Swagger (`/docs`) no
 * pasa por aquí: solo las rutas con el prefijo `/api`.
 */
export function noStoreMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Cache-buster `?_=<ms>` de los clientes (NextApp lo manda en cada GET): con no-store
  // ya no hace falta y los DTO con forbidNonWhitelisted lo rechazaban con 400
  // ("property _ should not exist"). Se quita antes de validar.
  // Express 5 recalcula req.query desde req.url en cada lectura: hay que quitarlo de la URL.
  req.url = sinCacheBuster(req.url);
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

/** `/api/x?_=123&a=1` → `/api/x?a=1`; sin `_` regresa la misma URL. */
export function sinCacheBuster(url: string): string {
  const i = url.indexOf('?');
  if (i < 0) return url;
  const params = new URLSearchParams(url.slice(i + 1));
  if (!params.has('_')) return url;
  params.delete('_');
  const qs = params.toString();
  return url.slice(0, i) + (qs ? `?${qs}` : '');
}
