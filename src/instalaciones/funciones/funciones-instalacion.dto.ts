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

  @ApiPropertyOptional({ description: 'El cliente (6) lee y cambia los parámetros de la TrackCam desde la app.' })
  @IsOptional()
  @IsBoolean()
  configCamaraApp?: boolean;

  @ApiPropertyOptional({ description: 'El cliente (6) edita zonas, usuarios, contactos y horario del panel desde la app.' })
  @IsOptional()
  @IsBoolean()
  configPanelApp?: boolean;

  @ApiPropertyOptional({ description: 'El cliente (6/7/9) crea geocercas con esta unidad y la asocia o quita desde la App. Solo equipos con posición (rastreador, AVL, teléfono, TrackCam, TrackGas, reloj).' })
  @IsOptional()
  @IsBoolean()
  geocercasApp?: boolean;
}
