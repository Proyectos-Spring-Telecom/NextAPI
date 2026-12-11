import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { AlarmasService } from '../alarmas.service';
import { CLAVES_TIPO_PROCEDIMIENTO, puedeEditar, SeccionPanel } from './panel-gestion.catalogos';
import { CONFIG_NO_HABILITADA } from 'src/instalaciones/funciones/funciones-instalacion.util';
import { PanelGestionDatos } from './panel-gestion.datos';
import {
  PanelContactoDto,
  PanelContactoParcialDto,
  PanelContactosOrdenDto,
  PanelHorarioDto,
  PanelProcedimientoDto,
  PanelUsuarioDto,
  PanelZonaDto,
} from './panel-gestion.dto';

/**
 * Gestión de paneles, nivel 1 (docs/paneles-gestion.md): lo que Next guarda de
 * cada panel. No se le manda nada al panel. Alcance igual que
 * `GET /alarmas/paneles/:id`; edición según `puedeEditar`.
 */
@ApiTags('Alarmas · gestión de paneles')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('alarmas')
export class PanelGestionController {
  constructor(
    private readonly alarmas: AlarmasService,
    private readonly datos: PanelGestionDatos,
  ) {}

  @Get('catalogos')
  @ApiOperation({ summary: 'Catálogos de la gestión de paneles: tipos de zona, de procedimiento y días' })
  catalogos() {
    return this.datos.catalogos();
  }

  @Get('paneles/:id/configuracion')
  @ApiOperation({ summary: 'Zonas, usuarios del panel, contactos, procedimientos, horario y lo que falta nombrar' })
  async configuracion(@Param('id', ParseIntPipe) id: number, @Request() req) {
    await this.verPanel(id, req);
    return this.datos.configuracion(id, Number(req.user.rol), await this.datos.configPanelApp(id));
  }

  @Put('paneles/:id/zonas/:zona')
  @ApiOperation({ summary: 'Nombrar una zona (crea o reemplaza)' })
  async guardarZona(@Param('id', ParseIntPipe) id: number, @Param('zona', ParseIntPipe) zona: number, @Body() dto: PanelZonaDto, @Request() req) {
    await this.editable(id, 'zonas', req);
    return this.datos.guardarZona(id, rango(zona, 1, 256, 'zona'), dto, Number(req.user.userId));
  }

  @Delete('paneles/:id/zonas/:zona')
  @HttpCode(204)
  async borrarZona(@Param('id', ParseIntPipe) id: number, @Param('zona', ParseIntPipe) zona: number, @Request() req) {
    await this.editable(id, 'zonas', req);
    await this.datos.borrarZona(id, zona, Number(req.user.userId));
  }

  @Put('paneles/:id/usuarios/:codigo')
  @ApiOperation({ summary: 'Nombrar un código de usuario del teclado o la app del panel (crea o reemplaza)' })
  async guardarUsuario(@Param('id', ParseIntPipe) id: number, @Param('codigo', ParseIntPipe) codigo: number, @Body() dto: PanelUsuarioDto, @Request() req) {
    await this.editable(id, 'usuarios', req);
    return this.datos.guardarUsuario(id, rango(codigo, 0, 9999, 'codigo'), dto, Number(req.user.userId));
  }

  @Delete('paneles/:id/usuarios/:codigo')
  @HttpCode(204)
  async borrarUsuario(@Param('id', ParseIntPipe) id: number, @Param('codigo', ParseIntPipe) codigo: number, @Request() req) {
    await this.editable(id, 'usuarios', req);
    await this.datos.borrarUsuario(id, codigo, Number(req.user.userId));
  }

  @Post('paneles/:id/contactos')
  @ApiOperation({ summary: 'Agregar un contacto al final de la lista (máximo 10)' })
  async crearContacto(@Param('id', ParseIntPipe) id: number, @Body() dto: PanelContactoDto, @Request() req) {
    await this.editable(id, 'contactos', req);
    return this.datos.crearContacto(id, dto, Number(req.user.userId));
  }

  @Put('paneles/:id/contactos/orden')
  @ApiOperation({ summary: 'Reordenar los contactos (todos los activos, en el orden nuevo)' })
  async ordenarContactos(@Param('id', ParseIntPipe) id: number, @Body() dto: PanelContactosOrdenDto, @Request() req) {
    await this.editable(id, 'contactos', req);
    return this.datos.ordenarContactos(id, dto.ids, Number(req.user.userId));
  }

  @Patch('paneles/:id/contactos/:idContacto')
  async editarContacto(
    @Param('id', ParseIntPipe) id: number,
    @Param('idContacto', ParseIntPipe) idContacto: number,
    @Body() dto: PanelContactoParcialDto,
    @Request() req,
  ) {
    await this.editable(id, 'contactos', req);
    return this.datos.editarContacto(id, idContacto, dto, Number(req.user.userId));
  }

  @Delete('paneles/:id/contactos/:idContacto')
  @HttpCode(204)
  async borrarContacto(@Param('id', ParseIntPipe) id: number, @Param('idContacto', ParseIntPipe) idContacto: number, @Request() req) {
    await this.editable(id, 'contactos', req);
    await this.datos.borrarContacto(id, idContacto, Number(req.user.userId));
  }

  @Put('paneles/:id/procedimientos/:tipo')
  @ApiOperation({ summary: 'Procedimiento de monitoreo para un tipo de alarma (crea o reemplaza)' })
  async guardarProcedimiento(@Param('id', ParseIntPipe) id: number, @Param('tipo') tipo: string, @Body() dto: PanelProcedimientoDto, @Request() req) {
    await this.editable(id, 'procedimientos', req);
    return this.datos.guardarProcedimiento(id, tipoProcedimiento(tipo), dto, Number(req.user.userId));
  }

  @Delete('paneles/:id/procedimientos/:tipo')
  @HttpCode(204)
  async borrarProcedimiento(@Param('id', ParseIntPipe) id: number, @Param('tipo') tipo: string, @Request() req) {
    await this.editable(id, 'procedimientos', req);
    await this.datos.borrarProcedimiento(id, tipoProcedimiento(tipo), Number(req.user.userId));
  }

  @Put('paneles/:id/horario')
  @ApiOperation({ summary: 'Horario esperado de armado y desarmado (reemplaza la semana completa)' })
  async guardarHorario(@Param('id', ParseIntPipe) id: number, @Body() dto: PanelHorarioDto, @Request() req) {
    await this.editable(id, 'horario', req);
    return this.datos.guardarHorario(id, dto, Number(req.user.userId));
  }

  /** 403/404 igual que el detalle del panel. */
  private async verPanel(id: number, req: any): Promise<void> {
    await this.alarmas.findPanelById(id, req.user.rol, req.user.idCliente, req.user.userId);
  }

  private async editable(id: number, seccion: SeccionPanel, req: any): Promise<void> {
    await this.verPanel(id, req);
    const rol = Number(req.user.rol);
    if (puedeEditar(seccion, rol, true)) {
      // El rol puede, pero el cliente necesita el permiso de la instalación.
      if (!puedeEditar(seccion, rol, await this.datos.configPanelApp(id))) {
        throw new ForbiddenException({
          message: 'La edición del panel no está habilitada para el cliente en este inmueble. Operación la enciende en Funciones.',
          codigo: CONFIG_NO_HABILITADA,
        });
      }
      return;
    }
    throw new ForbiddenException('Tu rol no puede editar esta sección del panel');
  }
}

function rango(v: number, min: number, max: number, campo: string): number {
  if (v < min || v > max) throw new BadRequestException(`${campo} debe estar entre ${min} y ${max}`);
  return v;
}

function tipoProcedimiento(tipo: string): string {
  const t = String(tipo ?? '').toLowerCase();
  if (!CLAVES_TIPO_PROCEDIMIENTO.includes(t)) {
    throw new BadRequestException(`tipo debe ser uno de: ${CLAVES_TIPO_PROCEDIMIENTO.join(', ')}`);
  }
  return t;
}
