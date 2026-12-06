import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { ComandosService } from './comandos.service';
import { COMANDO_UBICAR, protocoloUbicar, UBICAR_VIGENCIA_MS } from './ubicar';

type Equipo = { idInstalacion: number; idDispositivo: number; protocolo: string | null };

@Injectable()
export class UbicarService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantFilter: TenantFilterService,
    private readonly comandos: ComandosService,
  ) {}

  private async equipo(idInstalacion: number): Promise<Equipo | null> {
    const [r] = (await this.dataSource.query(
      `SELECT i.Id AS idInstalacion, d.Id AS idDispositivo, d.IdTipoDispositivo AS idTipoDispositivo,
              ma.Nombre AS marca, mo.Nombre AS modelo
         FROM Instalaciones i
         JOIN Dispositivos d ON d.Id = i.IdDispositivo
         LEFT JOIN CatModelos mo ON mo.Id = d.IdModelo
         LEFT JOIN CatMarcas ma ON ma.Id = mo.IdCatMarcas
        WHERE i.Id = ? AND i.Estatus = 1`,
      [idInstalacion],
    )) as Array<{ idInstalacion: number; idDispositivo: number; idTipoDispositivo: number; marca: string | null; modelo: string | null }>;
    if (!r) return null;
    return { idInstalacion: Number(r.idInstalacion), idDispositivo: Number(r.idDispositivo), protocolo: protocoloUbicar(r) };
  }

  /** Una unidad: encola UBICAR y lo publica. */
  async ubicar(alcance: UsuarioAlcance, idInstalacion: number) {
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    const e = await this.equipo(idInstalacion);
    if (!e) throw new NotFoundException('Instalación no encontrada');
    if (!e.protocolo) {
      throw new ConflictException({ message: 'Este equipo no permite pedir una transmisión desde Next.', codigo: 'UBICAR_NO_DISPONIBLE' });
    }
    const ids = await this.comandos.encolar({
      idDispositivo: e.idDispositivo,
      protocolo: e.protocolo,
      comandos: [COMANDO_UBICAR],
      idUsuario: alcance.userId,
      vigenciaMs: UBICAR_VIGENCIA_MS,
    });
    await this.comandos.publicar(ids);
    return {
      status: 'success',
      message: 'Se pidió la posición; llega en cuanto el equipo conteste.',
      data: { comando: ids[0], protocolo: e.protocolo, venceEnMinutos: UBICAR_VIGENCIA_MS / 60_000 },
    };
  }

  /** Varias unidades (operación): cada una por su lado; las que no aplican se reportan sin fallar el lote. */
  async ubicarVarias(alcance: UsuarioAlcance, idInstalaciones: number[]) {
    const enviados: Array<{ idInstalacion: number; comando: number }> = [];
    const noEnviados: Array<{ idInstalacion: number; motivo: string }> = [];
    const ids: number[] = [];
    for (const id of [...new Set(idInstalaciones.map(Number))]) {
      try {
        await this.tenantFilter.assertInstalacionVisible(alcance, id);
        const e = await this.equipo(id);
        if (!e) {
          noEnviados.push({ idInstalacion: id, motivo: 'Instalación no encontrada' });
          continue;
        }
        if (!e.protocolo) {
          noEnviados.push({ idInstalacion: id, motivo: 'El equipo no permite pedir una transmisión' });
          continue;
        }
        const [c] = await this.comandos.encolar({
          idDispositivo: e.idDispositivo,
          protocolo: e.protocolo,
          comandos: [COMANDO_UBICAR],
          idUsuario: alcance.userId,
          vigenciaMs: UBICAR_VIGENCIA_MS,
        });
        ids.push(c);
        enviados.push({ idInstalacion: id, comando: c });
      } catch (err) {
        noEnviados.push({ idInstalacion: id, motivo: (err as Error)?.message || 'No visible' });
      }
    }
    if (ids.length) await this.comandos.publicar(ids);
    return { status: 'success', message: `Transmisión pedida a ${enviados.length} unidades.`, data: { enviados, noEnviados } };
  }
}
