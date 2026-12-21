import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsBoolean,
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

/**
 * Body del reporte de distancia recorrida.
 * Misma resolución de instalaciones que `posiciones` / paso-por-poi.
 */
export class DistanciaDto {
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
  @ValidateIf((o: DistanciaDto) => o.filtro != null)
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
      'Página (1..N). Si se envía `page` o `limit` la respuesta va paginada: ' +
      '`data.filas` = solo esa página, `data.recorridos[].posiciones` = [] y se agrega `paginated`. ' +
      'Sin ambos → respuesta completa como siempre (sin `filas` ni `paginated`).',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: 'Renglones por página (1..200). Default 20 cuando se pagina.',
    example: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    description:
      'Agrega el resumen de jornada por día de cada unidad (primer encendido, último apagado, ' +
      'tiempos por estado, horas de motor). Máximo 31 días. Sin él, la respuesta no cambia.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  incluirJornada?: boolean;

  @ApiPropertyOptional({
    description:
      'Solo totales y `porDia` (km por día) de cada recorrido, sin posiciones ni `filas`. Calcula por lotes ' +
      'de unidades con memoria acotada, así que admite toda la flota y periodos largos. Ignora `page` y ' +
      '`limit`. Úsalo cuando solo se necesitan los km (por ejemplo, el Excel de km por día).',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  soloResumen?: boolean;
}
