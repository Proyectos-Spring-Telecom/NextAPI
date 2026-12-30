import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';

export class AlertaEnteradoItemDto {
  @ApiProperty({ example: 1234 })
  @IsInt()
  @Min(1)
  idInstalacion: number;

  @ApiProperty({ enum: [9, 10, 11], example: 9, description: 'Estado actual de la unidad: 9 batería baja u 11 movimiento. 10 (falta de energía) se atiende en Consola: ese ítem regresa `ok: false` con el motivo, sin rechazar los demás' })
  @IsIn([9, 10, 11])
  estado: number;
}

export class AlertasEnteradoDto {
  @ApiProperty({ type: [AlertaEnteradoItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AlertaEnteradoItemDto)
  items: AlertaEnteradoItemDto[];

  @ApiPropertyOptional({ example: 'Se llamó al cliente, unidad en taller', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comentario?: string;
}
