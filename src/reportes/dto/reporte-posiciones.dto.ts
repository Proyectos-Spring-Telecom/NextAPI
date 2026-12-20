import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  FILTROS_PASO_POR_POI,
  type FiltroPasoPorPoi,
} from './paso-por-poi.dto';

/**
 * Misma convención que histórico de monitoreo / `Posiciones.FechaHora`
 * (hora de pared, sin zona).
 */
const FECHA_REPORTE_RE =
  /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

export class ReportePosicionesDto {
  @ApiPropertyOptional({
    description:
      'Cliente del análisis (opcional). Sin él, el reporte cubre todos los clientes del alcance del rol del token. Con él, debe estar en ese alcance.',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  idCliente?: number;

  @ApiPropertyOptional({
    description:
      'Cómo interpretar `valores` para resolver instalaciones. ' +
      '`imei` / `numeroSerie` → `Dispositivos`; `placa` / `economico` → `Vehiculos`. ' +
      'Si se omite → todas las instalaciones activas del cliente con dispositivo e IMEI.',
    enum: FILTROS_PASO_POR_POI,
    example: 'imei',
  })
  @IsOptional()
  @IsIn([...FILTROS_PASO_POR_POI], {
    message: `filtro debe ser uno de: ${FILTROS_PASO_POR_POI.join(', ')}`,
  })
  filtro?: FiltroPasoPorPoi;

  @ApiPropertyOptional({
    description:
      'Valores a buscar según `filtro` (1..N). Obligatorio si se envía `filtro`. ' +
      'Sin coincidencias → respuesta vacía.',
    type: [String],
    example: ['860123456789012'],
  })
  @ValidateIf((o: ReportePosicionesDto) => o.filtro != null)
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  valores?: string[];

  @ApiProperty({
    description:
      'Inicio del periodo (inclusive). Formato: YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO sin zona.',
    example: '2026-09-01 00:00:00',
  })
  @IsString()
  @IsNotEmpty()
  @Matches(FECHA_REPORTE_RE, {
    message:
      'fechaInicio debe ser YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO 8601',
  })
  fechaInicio!: string;

  @ApiProperty({
    description:
      'Fin del periodo (inclusive). Formato: YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO sin zona.',
    example: '2026-09-14 23:59:59',
  })
  @IsString()
  @IsNotEmpty()
  @Matches(FECHA_REPORTE_RE, {
    message:
      'fechaFinal debe ser YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO 8601',
  })
  fechaFinal!: string;

  @ApiPropertyOptional({
    description:
      'Tamaño de página (1..1000, por defecto 500). Con él o con `cursor` el reporte va **por páginas** ' +
      '(docs/reporte-posiciones.md): filas ligeras, `resumen.porUnidadEstado` y `total` en la primera página, ' +
      'y `paginacion`. Sin ninguno de los dos, la respuesta completa anterior (se retira cuando el front migre).',
    example: 500,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limite?: number;

  @ApiPropertyOptional({
    description:
      'Cursor opaco de la página siguiente (`paginacion.cursorSiguiente`). No se construye a mano; ' +
      'se manda con el mismo body de la primera página.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  cursor?: string;
}
