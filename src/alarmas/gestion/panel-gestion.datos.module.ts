import { Module } from '@nestjs/common';
import { PanelGestionDatos } from './panel-gestion.datos';

/** Datos de gestión de paneles para alarmas (CRUD) e incidentes (Consola). */
@Module({
  providers: [PanelGestionDatos],
  exports: [PanelGestionDatos],
})
export class PanelGestionDatosModule {}
