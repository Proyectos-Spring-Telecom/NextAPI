import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { aZonaPared } from './zona-pared.util';

/** Respuestas HTTP para la sesión de NextApp: fechas con su zona real (ver zona-pared.util). */
@Injectable()
export class ZonaParedInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{ user?: { cli?: string } }>();
    if (req?.user?.cli !== 'nextapp') return next.handle();
    return next.handle().pipe(map((body) => aZonaPared(body)));
  }
}
