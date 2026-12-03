import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';

export class ParoMotorDto {
  @ApiProperty({ enum: ['activar', 'quitar'], example: 'activar' })
  @IsIn(['activar', 'quitar'])
  accion: 'activar' | 'quitar';

  @ApiProperty({ description: 'Por qué se manda (queda en la bitácora con el usuario). 5 a 255 caracteres.', example: 'Robo reportado por el cliente, folio 1234' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(5, 255)
  motivo: string;

  @ApiPropertyOptional({
    description:
      'Solo para activar: si la última posición va arriba de PARO_MOTOR_VELOCIDAD_MAX_KMH, el paro se rechaza salvo que el usuario lo confirme con `true`.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  confirmarEnMovimiento?: boolean;
}
