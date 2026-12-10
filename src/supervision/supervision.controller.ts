import { BadRequestException, Controller, Get, NotFoundException, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { EnumRoles } from 'src/common/estatus.enum';
import { Roles } from 'src/common/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { SupervisionConsultas, type Periodo } from './supervision.consultas';
import { paginar, periodoDeConsulta, porOperador } from './supervision.reglas';

type QueryPeriodo = { turno?: string; fechaInicio?: string; fechaFin?: string; page?: string; limit?: string };

/**
 * Supervisión de la operación (monitoreo y servicios de campo), solo lectura.
 * La consumen el front de Next y el textAgent con el JWT del usuario; el bot
 * de Telegram usa las mismas consultas. Ve toda la flota, así que por ahora
 * solo SA, DEV y ADMIN. Fechas ISO con offset de México; duraciones en minutos.
 */
@ApiTags('Supervisión')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN)
@Controller('supervision')
export class SupervisionController {
  constructor(private readonly consultas: SupervisionConsultas) {}

  @Get('turno')
  @ApiOperation({ summary: 'Reporte de turno como datos: alertas, operadores, incidentes, servicios de campo, paros y sin reporte' })
  @ApiQuery({ name: 'turno', required: false, enum: ['actual', 'anterior'] })
  @ApiQuery({ name: 'fechaInicio', required: false, description: 'YYYY-MM-DD (en lugar de turno; máx. 31 días)' })
  @ApiQuery({ name: 'fechaFin', required: false, description: 'YYYY-MM-DD' })
  turno(@Query() q: QueryPeriodo) {
    return this.consultas.resumen(this.periodo(q));
  }

  @Get('equipo')
  @ApiOperation({ summary: 'Equipo operativo activo: monitoreo (jefe y monitoristas) y técnicos de campo, con último acceso' })
  equipo() {
    return this.consultas.equipo();
  }

  @Get('incidentes')
  @ApiOperation({ summary: 'Incidentes abiertos o cerrados en el periodo, con primera respuesta, cierre y resultado' })
  async incidentes(@Query() q: QueryPeriodo) {
    const p = this.periodo(q);
    const xs = await this.consultas.incidentes(p);
    return { ...paginar(xs, q.page, q.limit), resumen: { total: xs.length, abiertos: xs.filter((x) => x.abierto).length }, periodo: p.nombre };
  }

  @Get('incidentes/:id')
  @ApiOperation({ summary: 'Un incidente con su bitácora completa' })
  async incidente(@Param('id', ParseIntPipe) id: number) {
    const i = await this.consultas.incidente(id);
    if (!i) throw new NotFoundException(`No existe el incidente ${id}`);
    return i;
  }

  @Get('alertas')
  @ApiOperation({ summary: 'Inicio de cada episodio de alerta del periodo y cómo se atendió («Enterado» o incidente)' })
  @ApiQuery({ name: 'estatus', required: false, enum: ['ENTERADO', 'INCIDENTE', 'SIN_ATENDER'] })
  async alertas(@Query() q: QueryPeriodo & { estatus?: string }) {
    const p = this.periodo(q);
    const todas = await this.consultas.alertas(p);
    const xs = q.estatus ? todas.filter((a) => a.estatus === q.estatus!.toUpperCase()) : todas;
    return {
      ...paginar(xs, q.page, q.limit),
      resumen: {
        total: todas.length,
        enterado: todas.filter((a) => a.estatus === 'ENTERADO').length,
        incidente: todas.filter((a) => a.estatus === 'INCIDENTE').length,
        sinAtender: todas.filter((a) => a.estatus === 'SIN_ATENDER').length,
      },
      periodo: p.nombre,
    };
  }

  @Get('operadores')
  @ApiOperation({ summary: 'Atenciones y tiempo promedio de respuesta por operador' })
  @ApiQuery({ name: 'nombre', required: false })
  async operadores(@Query() q: QueryPeriodo & { nombre?: string }) {
    const p = this.periodo(q);
    const data = porOperador(await this.consultas.respuestas(p, q.nombre?.trim() || undefined)).map((o) => ({
      ...o,
      promedioMin: Math.round(o.promedioMin * 10) / 10,
    }));
    return { data, periodo: p.nombre };
  }

  @Get('servicios')
  @ApiOperation({ summary: 'Órdenes de servicio con actividad en el periodo (técnicos de campo)' })
  @ApiQuery({ name: 'tecnico', required: false, description: 'Parte del nombre' })
  @ApiQuery({ name: 'idTecnico', required: false })
  @ApiQuery({ name: 'estatus', required: false, enum: ['PROGRAMADA', 'EN_CURSO', 'CERRADA', 'NO_CUMPLIDA', 'CANCELADA'] })
  async servicios(@Query() q: QueryPeriodo & { tecnico?: string; idTecnico?: string; estatus?: string }) {
    const p = this.periodo(q);
    const idTecnico = q.idTecnico ? Number(q.idTecnico) : undefined;
    if (idTecnico !== undefined && !Number.isInteger(idTecnico)) throw new BadRequestException('idTecnico debe ser numérico');
    const todos = await this.consultas.servicios(p, { tecnico: q.tecnico?.trim() || undefined, idTecnico });
    const xs = q.estatus ? todos.filter((s) => s.estatus === q.estatus!.toUpperCase()) : todos;
    return { ...paginar(xs, q.page, q.limit), resumen: await this.consultas.resumenServicios(p), periodo: p.nombre };
  }

  @Get('paros')
  @ApiOperation({ summary: 'Paros de motor del periodo: quién, motivo y cómo terminaron' })
  async paros(@Query() q: QueryPeriodo) {
    const p = this.periodo(q);
    const xs = await this.consultas.paros(p);
    return { ...paginar(xs, q.page, q.limit), periodo: p.nombre };
  }

  @Get('sin-reporte')
  @ApiOperation({ summary: 'Unidades sin reporte ahora, de la más antigua a la más reciente' })
  async sinReporte(@Query() q: { page?: string; limit?: string }) {
    return paginar(await this.consultas.sinReporte(), q.page, q.limit);
  }

  @Get('unidades')
  @ApiOperation({ summary: 'Busca unidades activas por económico, placa, nombre, eco o IMEI (máx. 20)' })
  @ApiQuery({ name: 'buscar', required: true })
  async unidades(@Query('buscar') buscar?: string) {
    const texto = (buscar ?? '').trim();
    if (texto.length < 2) throw new BadRequestException('buscar debe tener al menos 2 caracteres');
    return { data: await this.consultas.buscarUnidades(texto) };
  }

  @Get('unidades/:idInstalacion')
  @ApiOperation({ summary: 'Lo que le pasó a una unidad en el periodo: alertas, incidentes, paros y último reporte' })
  async unidad(@Param('idInstalacion', ParseIntPipe) idInstalacion: number, @Query() q: QueryPeriodo) {
    const u = await this.consultas.unidad(idInstalacion, this.periodo(q));
    if (!u) throw new NotFoundException(`No existe la instalación ${idInstalacion}`);
    return u;
  }

  private periodo(q: QueryPeriodo): Periodo {
    try {
      return periodoDeConsulta(q, nowMexicoCityAsUtcDate());
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
