import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, MaxLength } from 'class-validator';

export class UpdateUsuarioCorreoDto {
  @ApiProperty({
    description: 'Correo nuevo. Es también el usuario con el que entra la persona.',
    example: 'operador@empresa.com',
    maxLength: 100,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsNotEmpty({ message: 'El correo es obligatorio' })
  @IsEmail({}, { message: 'El correo no es válido' })
  @MaxLength(100, { message: 'El correo no puede exceder los 100 caracteres' })
  correo: string;
}
