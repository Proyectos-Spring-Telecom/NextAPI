import { ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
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
] as const) {
  @ApiPropertyOptional({
    description:
      'Cursor opaco de la página siguiente (`data.cursorSiguiente`), con el mismo body. Trae las fotos ' +
      'anteriores a la última vista: no se repiten aunque entren fotos nuevas. Con él se ignora `page`.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  cursor?: string;
}
