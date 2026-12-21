import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import {
  GeocodificacionService,
  MAX_RESULTADOS_BUSQUEDA,
} from './geocodificacion.service';

/**
 * Coordenada ↔ dirección para el front de Next (antes en sionAPI). Con JWT: no
 * es un proxy abierto a Nominatim. Sin límite por usuario: un PDF o Excel con
 * direcciones hace muchas consultas; las protege la caché y la fila de 1 por segundo.
 */
@ApiTags('Geocodificación')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard)
@SkipThrottle()
@Controller('geocodificacion')
export class GeocodificacionController {
  constructor(private readonly geocodificacion: GeocodificacionService) {}

  @Get('reversa')
  @ApiOperation({
    summary: 'Coordenada → dirección',
    description:
      'Responde `{ address, full }`: `address` corta (vía y número, colonia, ciudad) y `full` completa. ' +
      '503 si Nominatim no responde o la fila está llena (el front usa su respaldo).',
  })
  @ApiQuery({ name: 'lat', example: 19.4326 })
  @ApiQuery({ name: 'lng', example: -99.1332 })
  reversa(@Query('lat') lat?: string, @Query('lng') lng?: string) {
    const la = Number(lat);
    const ln = Number(lng);
    if (
      lat == null ||
      lng == null ||
      !Number.isFinite(la) ||
      !Number.isFinite(ln) ||
      la < -90 ||
      la > 90 ||
      ln < -180 ||
      ln > 180
    ) {
      throw new BadRequestException('lat/lng inválidos');
    }
    return this.geocodificacion.reversa(la, ln);
  }

  @Get('buscar')
  @ApiOperation({
    summary: 'Texto → coordenadas',
    description:
      'Responde `{ found, lat, lng, address, full, resultados }`: el primer resultado arriba (igual que sionAPI) y ' +
      `en \`resultados\` hasta \`limite\` (1..${MAX_RESULTADOS_BUSQUEDA}, por defecto 1). Sin coincidencias, \`{ found: false, resultados: [] }\`.`,
  })
  @ApiQuery({ name: 'q', example: 'Plaza de la Constitución, Ciudad de México' })
  @ApiQuery({ name: 'limite', required: false, example: 5 })
  async buscar(@Query('q') q?: string, @Query('limite') limite?: string) {
    const texto = (q ?? '').trim();
    if (!texto) throw new BadRequestException('q requerido');
    if (texto.length > 300) throw new BadRequestException('q demasiado largo');
    const resultados = await this.geocodificacion.buscar(texto, Number(limite ?? 1));
    return resultados.length
      ? { found: true, ...resultados[0], resultados }
      : { found: false, resultados: [] };
  }
}
