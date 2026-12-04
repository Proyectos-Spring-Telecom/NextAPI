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
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}
