import { Column, Entity, PrimaryColumn } from 'typeorm';
import { applySchema } from 'src/common/apply-schema.decorator';

/** Doble factor (TOTP) opcional por usuario. Sin fila o Activo=0: el login sigue igual. */
@applySchema
@Entity({ name: 'UsuariosDosFactor' })
export class UsuariosDosFactor {
  @PrimaryColumn('bigint', { name: 'IdUsuario' })
  idUsuario: number;

  /** Secreto TOTP cifrado (AES-256-GCM con DOS_FACTOR_KEY). */
  @Column('varchar', { name: 'SecretoCifrado', length: 255 })
  secretoCifrado: string;

  @Column('tinyint', { name: 'Activo', default: () => "'0'" })
  activo: number;

  /** Hashes bcrypt de los códigos de respaldo vigentes (JSON array). */
  @Column('text', { name: 'CodigosRespaldo', nullable: true })
  codigosRespaldo: string | null;

  /** Último paso TOTP aceptado: el mismo código no vale dos veces. */
  @Column('bigint', { name: 'UltimoPaso', nullable: true })
  ultimoPaso: number | null;

  @Column('int', { name: 'Fallos', default: () => "'0'" })
  fallos: number;

  @Column('datetime', { name: 'BloqueadoHasta', nullable: true })
  bloqueadoHasta: Date | null;

  @Column('datetime', { name: 'FechaActivacion', nullable: true })
  fechaActivacion: Date | null;

  @Column('datetime', { name: 'FechaCreacion', default: () => 'CURRENT_TIMESTAMP' })
  fechaCreacion: Date;

  @Column('datetime', { name: 'FechaActualizacion', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
  fechaActualizacion: Date;
}
