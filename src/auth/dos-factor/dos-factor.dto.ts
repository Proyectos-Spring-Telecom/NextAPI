import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CodigoDosFactorDto {
  @ApiProperty({ description: 'Código de 6 dígitos del autenticador, o un código de respaldo `xxxx-xxxx`.', example: '123456' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  codigo!: string;
}

export class VerificarDosFactorDto extends CodigoDosFactorDto {
  @ApiProperty({ description: '`desafio` que devolvió `POST /login` (vence en 5 min).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  desafio!: string;
}

export class DesactivarDosFactorDto extends CodigoDosFactorDto {
  @ApiProperty({ description: 'Contraseña actual del usuario.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password!: string;
}
