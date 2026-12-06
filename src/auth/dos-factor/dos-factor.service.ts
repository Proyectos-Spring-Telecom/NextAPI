import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { UsuariosDosFactor } from 'src/entities/UsuariosDosFactor';
import { Usuarios } from 'src/entities/Usuarios';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import type { ClienteSesion } from '../auth-tokens.service';
import { cifrar, descifrar, dosFactorConfigurado, secretoDesafio } from './cifrado.util';
import {
  normalizarRespaldo,
  nuevoSecreto,
  nuevosCodigosRespaldo,
  otpauthUrl,
  verificarTotp,
} from './totp.util';

/** Fallos seguidos antes de bloquear la verificación. */
export const DOS_FACTOR_MAX_FALLOS = 5;
export const DOS_FACTOR_BLOQUEO_MIN = 15;
export const DESAFIO_EXPIRA_S = 300;

interface DesafioPayload {
  sub: number;
  typ: '2fa';
  cli?: ClienteSesion | null;
}

export type ResultadoCodigo = { ok: true; paso: number | null; respaldoUsado: boolean } | { ok: false };

/**
 * Doble factor TOTP, OPCIONAL por usuario (decisión de Israel, 4/12/2026): sin
 * activarlo, el login queda exactamente igual. PIN de operadores, refresh e
 * integraciones no cambian.
 */
@Injectable()
export class DosFactorService {
  private readonly logger = new Logger(DosFactorService.name);

  constructor(
    @InjectRepository(UsuariosDosFactor)
    private readonly repo: Repository<UsuariosDosFactor>,
    @InjectRepository(Usuarios)
    private readonly usuarios: Repository<Usuarios>,
    private readonly jwt: JwtService,
  ) {}

  private asegurarConfigurado() {
    if (!dosFactorConfigurado()) throw new ServiceUnavailableException('El doble factor no está disponible en este servidor');
  }

  /** ¿El usuario tiene el doble factor activo? (sin fila o sin llave: no). */
  async activo(idUsuario: number): Promise<boolean> {
    try {
      const fila = await this.repo.findOne({ where: { idUsuario }, select: { idUsuario: true, activo: true } });
      return Number(fila?.activo) === 1;
    } catch (e) {
      // Sin la tabla (despliegue antes del SQL) el login no se rompe: nadie tiene doble factor todavía.
      this.logger.error(`2FA: no se pudo leer UsuariosDosFactor — ${(e as Error)?.message}`);
      return false;
    }
  }

  async estado(idUsuario: number) {
    const fila = await this.repo.findOne({ where: { idUsuario } });
    const activo = Number(fila?.activo) === 1;
    return {
      data: {
        disponible: dosFactorConfigurado(),
        activo,
        fechaActivacion: activo ? fila?.fechaActivacion ?? null : null,
        codigosRespaldoRestantes: activo ? this.hashes(fila!).length : 0,
      },
    };
  }

  /** Paso 1 de la activación: secreto nuevo (pendiente) y el QR. Reemplaza uno pendiente anterior. */
  async iniciar(idUsuario: number) {
    this.asegurarConfigurado();
    const actual = await this.repo.findOne({ where: { idUsuario } });
    if (Number(actual?.activo) === 1) throw new ConflictException('El doble factor ya está activo; desactívalo primero');
    const usuario = await this.usuarios.findOne({ where: { id: idUsuario }, select: { id: true, userName: true } });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');
    const secreto = nuevoSecreto();
    // Reemplaza un pendiente anterior (tocar «Activar» dos veces no debe chocar con la llave).
    await this.repo.query(
      `INSERT INTO UsuariosDosFactor (IdUsuario, SecretoCifrado, Activo, CodigosRespaldo, UltimoPaso, Fallos, BloqueadoHasta, FechaActivacion)
       VALUES (?, ?, 0, NULL, NULL, 0, NULL, NULL)
       ON DUPLICATE KEY UPDATE SecretoCifrado = VALUES(SecretoCifrado), Activo = 0, CodigosRespaldo = NULL,
         UltimoPaso = NULL, Fallos = 0, BloqueadoHasta = NULL, FechaActivacion = NULL`,
      [idUsuario, cifrar(secreto)],
    );
    this.logger.log(`2FA: activación iniciada (userId=${idUsuario})`);
    return { data: { secreto, otpauthUrl: otpauthUrl(secreto, usuario.userName) } };
  }

  /** Paso 2: el usuario teclea el código del autenticador; se activa y se entregan los códigos de respaldo (una sola vez). */
  async activar(idUsuario: number, codigo: string) {
    this.asegurarConfigurado();
    const fila = await this.repo.findOne({ where: { idUsuario } });
    if (!fila) throw new BadRequestException('Primero inicia la activación');
    if (Number(fila.activo) === 1) throw new ConflictException('El doble factor ya está activo');
    const paso = verificarTotp(descifrar(fila.secretoCifrado), codigo, null);
    if (paso == null) throw new BadRequestException('El código no es correcto. Revisa la hora del teléfono e inténtalo de nuevo.');
    const codigos = nuevosCodigosRespaldo();
    await this.repo.update(
      { idUsuario },
      {
        activo: 1,
        ultimoPaso: paso,
        fallos: 0,
        bloqueadoHasta: null,
        codigosRespaldo: JSON.stringify(await Promise.all(codigos.map((c) => bcrypt.hash(c, 10)))),
        fechaActivacion: nowMexicoCityAsUtcDate(),
      },
    );
    this.logger.log(`2FA: activado (userId=${idUsuario})`);
    return { status: 'success', message: 'Doble factor activado.', data: { codigosRespaldo: codigos } };
  }

  /** Desactivar: contraseña + código vigente (o de respaldo). */
  async desactivar(idUsuario: number, password: string, codigo: string) {
    const fila = await this.filaActiva(idUsuario);
    await this.asegurarPassword(idUsuario, password);
    await this.exigirCodigo(fila, codigo);
    await this.repo.delete({ idUsuario });
    this.logger.log(`2FA: desactivado por el usuario (userId=${idUsuario})`);
    return { status: 'success', message: 'Doble factor desactivado.' };
  }

  async regenerarRespaldo(idUsuario: number, codigo: string) {
    const fila = await this.filaActiva(idUsuario);
    await this.exigirCodigo(fila, codigo);
    const codigos = nuevosCodigosRespaldo();
    await this.repo.update(
      { idUsuario },
      { codigosRespaldo: JSON.stringify(await Promise.all(codigos.map((c) => bcrypt.hash(c, 10)))) },
    );
    this.logger.log(`2FA: códigos de respaldo regenerados (userId=${idUsuario})`);
    return { status: 'success', message: 'Códigos de respaldo nuevos.', data: { codigosRespaldo: codigos } };
  }

  /** Administración (roles 1–3): quitar el doble factor a quien perdió el teléfono y los códigos. */
  async restablecer(idUsuario: number, idAdmin: number) {
    const r = await this.repo.delete({ idUsuario });
    if (!r.affected) throw new NotFoundException('El usuario no tiene doble factor');
    this.logger.warn(`2FA: restablecido por administración (userId=${idUsuario}, admin=${idAdmin})`);
    return { status: 'success', message: 'Doble factor quitado; el usuario entra solo con contraseña.' };
  }

  // ---- Login ----

  emitirDesafio(idUsuario: number, cliente?: ClienteSesion | null): string {
    const payload: DesafioPayload = { sub: Number(idUsuario), typ: '2fa', cli: cliente ?? null };
    return this.jwt.sign(payload, { secret: secretoDesafio(), expiresIn: DESAFIO_EXPIRA_S });
  }

  /** Valida el desafío y el código; devuelve el usuario y el cliente de la sesión a abrir. */
  async verificarDesafio(desafio: string, codigo: string): Promise<{ idUsuario: number; cliente: ClienteSesion | null; respaldoUsado: boolean; respaldoRestantes: number }> {
    this.asegurarConfigurado();
    let p: DesafioPayload;
    try {
      p = this.jwt.verify<DesafioPayload>(desafio, { secret: secretoDesafio() });
    } catch {
      throw new UnauthorizedException('La verificación venció; vuelve a iniciar sesión');
    }
    if (p?.typ !== '2fa' || !p.sub) throw new UnauthorizedException('La verificación venció; vuelve a iniciar sesión');
    const fila = await this.repo.findOne({ where: { idUsuario: p.sub } });
    if (!fila || Number(fila.activo) !== 1) throw new UnauthorizedException('La verificación venció; vuelve a iniciar sesión');
    const r = await this.exigirCodigo(fila, codigo);
    return { idUsuario: Number(p.sub), cliente: p.cli ?? null, respaldoUsado: r.respaldoUsado, respaldoRestantes: r.restantes };
  }

  // ---- internos ----

  private hashes(fila: UsuariosDosFactor): string[] {
    try {
      const v = JSON.parse(fila.codigosRespaldo ?? '[]');
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private async filaActiva(idUsuario: number): Promise<UsuariosDosFactor> {
    this.asegurarConfigurado();
    const fila = await this.repo.findOne({ where: { idUsuario } });
    if (!fila || Number(fila.activo) !== 1) throw new BadRequestException('El doble factor no está activo');
    return fila;
  }

  private async asegurarPassword(idUsuario: number, password: string) {
    const u = await this.usuarios
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: idUsuario })
      .getOne();
    if (!u?.passwordHash || !(await bcrypt.compare(String(password ?? ''), u.passwordHash))) {
      throw new BadRequestException('La contraseña no es correcta');
    }
  }

  /**
   * TOTP (sin repetir paso) o un código de respaldo (se consume). Bloquea
   * DOS_FACTOR_BLOQUEO_MIN minutos tras DOS_FACTOR_MAX_FALLOS fallos seguidos.
   */
  private async exigirCodigo(fila: UsuariosDosFactor, codigo: string): Promise<{ respaldoUsado: boolean; restantes: number }> {
    const ahora = nowMexicoCityAsUtcDate();
    if (fila.bloqueadoHasta && new Date(fila.bloqueadoHasta).getTime() > ahora.getTime()) {
      throw new ForbiddenException(`Demasiados intentos. Espera ${DOS_FACTOR_BLOQUEO_MIN} minutos e inténtalo de nuevo.`);
    }
    const idUsuario = Number(fila.idUsuario);
    const paso = verificarTotp(descifrar(fila.secretoCifrado), codigo, fila.ultimoPaso != null ? Number(fila.ultimoPaso) : null);
    if (paso != null) {
      await this.repo.update({ idUsuario }, { ultimoPaso: paso, fallos: 0, bloqueadoHasta: null });
      return { respaldoUsado: false, restantes: this.hashes(fila).length };
    }
    const respaldo = normalizarRespaldo(codigo);
    if (respaldo) {
      const hashes = this.hashes(fila);
      for (let i = 0; i < hashes.length; i++) {
        if (await bcrypt.compare(respaldo, hashes[i])) {
          const quedan = hashes.filter((_, j) => j !== i);
          await this.repo.update({ idUsuario }, { codigosRespaldo: JSON.stringify(quedan), fallos: 0, bloqueadoHasta: null });
          this.logger.log(`2FA: código de respaldo usado (userId=${idUsuario}, quedan=${quedan.length})`);
          return { respaldoUsado: true, restantes: quedan.length };
        }
      }
    }
    const fallos = Number(fila.fallos ?? 0) + 1;
    const bloquear = fallos >= DOS_FACTOR_MAX_FALLOS;
    await this.repo.update(
      { idUsuario },
      bloquear
        ? { fallos: 0, bloqueadoHasta: new Date(ahora.getTime() + DOS_FACTOR_BLOQUEO_MIN * 60_000) }
        : { fallos },
    );
    this.logger.warn(`2FA: código incorrecto (userId=${idUsuario}, fallos=${fallos}${bloquear ? ', bloqueado' : ''})`);
    if (bloquear) throw new ForbiddenException(`Demasiados intentos. Espera ${DOS_FACTOR_BLOQUEO_MIN} minutos e inténtalo de nuevo.`);
    throw new BadRequestException('El código no es correcto');
  }
}
