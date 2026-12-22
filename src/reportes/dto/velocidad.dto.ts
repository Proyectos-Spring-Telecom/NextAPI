import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsBoolean,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { FILTROS_PASO_POR_POI, type FiltroPasoPorPoi } from './paso-por-poi.dto';

/**
 * Misma convención que histórico de monitoreo / `Posiciones.FechaHora`
 * (hora de pared, sin zona).
 */
const FECHA_REPORTE_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

export class VelocidadDto {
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

  @ApiProperty({
    description:
      'Velocidad mínima (km/h). Se incluyen posiciones con `Posiciones.Velocidad >= velocidad`.',
    example: 80,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  velocidad!: number;

  @ApiPropertyOptional({
    description:
      'Cómo interpretar `valores` para resolver instalaciones. ' +
      '`imei` / `numeroSerie` → `Dispositivos`; `placa` / `economico` → `Vehiculos`. ' +
      'Si se omite → todas las instalaciones activas del cliente de los tipos de `tiposProducto`.',
    enum: FILTROS_PASO_POR_POI,
    example: 'placa',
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
    example: ['ABC-123', 'XYZ-987'],
  })
  @ValidateIf((o: VelocidadDto) => o.filtro != null)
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
    message: 'fechaInicio debe ser YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO 8601',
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
    message: 'fechaFinal debe ser YYYY-MM-DD, YYYY-MM-DD HH:mm:ss o ISO 8601',
  })
  fechaFinal!: string;

  @ApiPropertyOptional({
    description:
      'Tipos de producto a incluir (CatTipoProducto): 1 vehículo, 2 activo, 3 inmueble, 4 persona ' +
      '(teléfonos, relojes). Sin él, solo vehículos. Cada fila trae `idTipoProducto`; las que no son ' +
      'vehículo llevan `placas`, `economico`, `modelo` e `imagen` en null. El exceso es `estado` 7, ' +
      'que solo marcan los equipos con umbral propio (AVL, Trackcam).',
    type: [Number],
    example: [1, 2, 4],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @Type(() => Number)
  @IsInt({ each: true })
  @IsIn([1, 2, 3, 4], { each: true, message: 'tiposProducto admite 1, 2, 3 y 4' })
  tiposProducto?: number[];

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
      'Página (1..N). Con `page` o `limit` la respuesta va paginada (`data.posiciones` = solo esa página, ' +
      '`data.total` = todas) y se agrega `paginated`. Sin ambos, respuesta completa hasta 100,000 filas (más → 400).',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: 'Filas por página (1..10000). Default 100 cuando se pagina.',
    example: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  limit?: number;
}
