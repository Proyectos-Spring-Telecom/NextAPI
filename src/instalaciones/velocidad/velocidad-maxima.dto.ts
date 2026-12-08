import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { VELOCIDAD_MAXIMA_MAX, VELOCIDAD_MAXIMA_MIN } from './velocidad-maxima.util';

/** Solo los campos enviados cambian. */
export class VelocidadMaximaDto {
  @ApiPropertyOptional({
    description: `km/h (${VELOCIDAD_MAXIMA_MIN}–${VELOCIDAD_MAXIMA_MAX}) a partir de los cuales la unidad va en exceso de velocidad. null quita el límite propio (vuelve al umbral del equipo).`,
    example: 110,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(VELOCIDAD_MAXIMA_MIN)
  @Max(VELOCIDAD_MAXIMA_MAX)
  velocidadMaxima?: number | null;

  @ApiPropertyOptional({ description: 'Solo operación (roles 1–5): el cliente puede cambiar la velocidad máxima desde la app o el web.' })
  @IsOptional()
  @IsBoolean()
  velocidadApp?: boolean;
}
