import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { applySchema } from 'src/common/apply-schema.decorator';
import { CatMarcas } from './CatMarcas';

@applySchema
@Index('FK_CatModelos_CatMarcas', ['idCatMarcas'])
@Entity('CatModelos')
export class CatModelos {
  @PrimaryGeneratedColumn({ type: 'bigint', name: 'Id' })
  id: number;

  @Column('varchar', { name: 'Nombre', length: 100 })
  nombre: string;

  @Column('varchar', { name: 'Descripcion', length: 255, nullable: true })
  descripcion: string | null;

  @Column('bigint', { name: 'IdCatMarcas' })
  idCatMarcas: number;

  /** El modelo trae cámara (galería de fotos en la app). Un accesorio por equipo va en Dispositivos.Camara. */
  @Column('tinyint', { name: 'Camara', default: () => "'0'" })
  camara: number;

  /** Video en vivo y foto/clip a petición (JT808/JT1078). */
  @Column('tinyint', { name: 'CamaraEnVivo', default: () => "'0'" })
  camaraEnVivo: number;

  /** Admite paro de motor desde Next. */
  @Column('tinyint', { name: 'ParoMotor', default: () => "'0'" })
  paroMotor: number;

  @Column('tinyint', { name: 'Estatus', default: () => "'1'" })
  estatus: number;

  @Column('datetime', {
    name: 'FechaCreacion',
    default: () => 'CURRENT_TIMESTAMP',
  })
  fechaCreacion: Date;

  @Column('datetime', {
    name: 'FechaActualizacion',
    default: () => 'CURRENT_TIMESTAMP',
    onUpdate: 'CURRENT_TIMESTAMP',
  })
  fechaActualizacion: Date;

  @ManyToOne(() => CatMarcas, {
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn([{ name: 'IdCatMarcas', referencedColumnName: 'id' }])
  idCatMarcas2: CatMarcas;
}
