import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { CLIENTES_SESION, type ClienteSesion } from '../auth-tokens.service';

export class LoginAuthDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty({ description: 'Usuario', example: 'ejemplo@ejemplo.com' })
  userName: string;

  @IsString()
  @IsNotEmpty()
  @ApiProperty({ description: 'Contraseña', example: 'contraseña1' })
  password: string;

  @IsOptional()
  @IsIn(CLIENTES_SESION)
  @ApiProperty({
    required: false,
    enum: CLIENTES_SESION,
    description: 'Cliente que inicia sesión. `nextapp` = sesión de la app de teléfono (refresh de 7 días, se renueva con cada uso). Sin el campo: web (8 h).',
  })
  cliente?: ClienteSesion;
}
