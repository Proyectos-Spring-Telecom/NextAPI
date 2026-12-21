import { PickType } from '@nestjs/swagger';
import { DistanciaDto } from './distancia.dto';

/**
 * Fotos del periodo (Visor de Imágenes). Mismo alcance, filtro (`imei`,
 * `numeroSerie`, `placa`, `economico`) y fechas que Distancia; `page`/`limit`
 * (1..200, por defecto 20).
 */
export class ReporteFotosDto extends PickType(DistanciaDto, [
  'idCliente',
  'filtro',
  'valores',
  'fechaInicio',
  'fechaFinal',
  'page',
  'limit',
] as const) {}
