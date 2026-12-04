import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Roles } from 'src/common/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { ReversaDto } from './dto/reversa.dto';
import { GeocodificacionService } from './geocodificacion.service';

/**
 * Dirección de un punto para cualquier usuario autenticado (NextApp: detalle de la unidad).
 * Misma caché y cola que el reporte de flota (Nominatim, 1 por segundo).
 */
@ApiTags('Geocodificación')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('geocodificacion')
export class GeocodificacionController {
  constructor(private readonly geo: GeocodificacionService) {}

  @Get('reversa')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Dirección de una coordenada (geocodificación inversa)',
    description:
      'Nominatim con caché en el back (~11 m, 7 días). `address` = null si no hay resultado o la geocodificación está apagada. ' +
      'Pedirla al abrir el detalle de una unidad, no por cada marcador. Throttle: 30 por minuto.',
  })
  @ApiResponse({ status: 200, description: '{ address: string | null, full: string | null }' })
  async reversa(@Query() q: ReversaDto) {
    const texto = await this.geo.direccion(q.lat, q.lng);
    return { address: texto, full: texto };
  }
}
