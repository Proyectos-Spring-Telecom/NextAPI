import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CLAVES_TIPO_ZONA } from './panel-gestion.catalogos';

const TEL = /^\d{10}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export class PanelZonaDto {
  @ApiProperty({ example: 'Botón de pánico recepción' })
  @IsString()
  @Length(1, 60)
  nombre: string;

  @ApiPropertyOptional({ enum: CLAVES_TIPO_ZONA })
  @IsOptional()
  @IsIn(CLAVES_TIPO_ZONA)
  tipo?: string | null;

  @ApiPropertyOptional({ example: 'Planta baja, junto a caja' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  ubicacion?: string | null;
}

export class PanelUsuarioDto {
  @ApiProperty({ example: 'Juan Pérez' })
  @IsString()
  @Length(1, 100)
  nombre: string;

  @ApiPropertyOptional({ example: 'Encargado' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  puesto?: string | null;

  @ApiPropertyOptional({ example: '7771234567' })
  @IsOptional()
  @Matches(TEL, { message: 'telefono debe tener 10 dígitos' })
  telefono?: string | null;
}

export class PanelContactoDto {
  @ApiProperty({ example: 'Juan Pérez' })
  @IsString()
  @Length(1, 100)
  nombre: string;

  @ApiPropertyOptional({ example: 'Encargado' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  relacion?: string | null;

  @ApiProperty({ example: '7771234567' })
  @Matches(TEL, { message: 'telefono debe tener 10 dígitos' })
  telefono: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(TEL, { message: 'telefonoAlterno debe tener 10 dígitos' })
  telefonoAlterno?: string | null;

  @ApiPropertyOptional({ example: 'Contesta de 8 a 20 h' })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  notas?: string | null;
}

export class PanelContactoParcialDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) relacion?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(TEL, { message: 'telefono debe tener 10 dígitos' }) telefono?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(TEL, { message: 'telefonoAlterno debe tener 10 dígitos' }) telefonoAlterno?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(250) notas?: string | null;
}

export class PanelContactosOrdenDto {
  @ApiProperty({ example: [15, 12, 18] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @Type(() => Number)
  @IsInt({ each: true })
  ids: number[];
}

export class PanelProcedimientoDto {
  @ApiProperty({ example: 'Llamar al encargado; si no contesta, policía.' })
  @IsString()
  @Length(1, 2000)
  instrucciones: string;
}

export class PanelHorarioDiaDto {
  @ApiProperty({ minimum: 1, maximum: 7, description: '1 = lunes … 7 = domingo' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  dia: number;

  @ApiPropertyOptional({ example: '21:00', nullable: true })
  @IsOptional()
  @Matches(HORA, { message: 'horaArmado debe ser HH:mm' })
  horaArmado?: string | null;

  @ApiPropertyOptional({ example: '07:00', nullable: true })
  @IsOptional()
  @Matches(HORA, { message: 'horaDesarmado debe ser HH:mm' })
  horaDesarmado?: string | null;
}

export class PanelHorarioDto {
  @ApiProperty({ example: 15 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(120)
  toleranciaMin: number;

  @ApiProperty({ type: [PanelHorarioDiaDto] })
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => PanelHorarioDiaDto)
  dias: PanelHorarioDiaDto[];
}
