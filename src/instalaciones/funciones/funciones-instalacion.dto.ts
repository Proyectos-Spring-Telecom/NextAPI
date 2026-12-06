import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/** Solo los campos enviados cambian. */
export class FuncionesInstalacionDto {
  @ApiPropertyOptional({ description: 'Galería de fotos en la app y el web.' })
  @IsOptional()
  @IsBoolean()
  fotos?: boolean;

  @ApiPropertyOptional({ description: 'Video en vivo y foto/clip a petición.' })
  @IsOptional()
  @IsBoolean()
  camaraEnVivo?: boolean;

  @ApiPropertyOptional({ description: 'Paro de motor desde Next.' })
  @IsOptional()
  @IsBoolean()
  paroMotor?: boolean;
}
