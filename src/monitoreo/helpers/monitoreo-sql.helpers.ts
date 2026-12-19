import { sqlHorarioPanel } from 'src/alarmas/panel-horario.util';
import { sqlAlarmaPanel, sqlArmadoPanel } from 'src/alarmas/panel-estado.util';
import { SelectQueryBuilder } from 'typeorm';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Vehiculos } from 'src/entities/Vehiculos';
import { Activos } from 'src/entities/Activos';
import { Inmuebles } from 'src/entities/Inmuebles';
import { Personas } from 'src/entities/Personas';
import { PanelAlarma } from 'src/entities/PanelAlarma';
import { UltimoEventoAlarma } from 'src/entities/UltimoEventoAlarma';
import { CatMarcas } from 'src/entities/CatMarcas';
import { CatModelos } from 'src/entities/CatModelos';
import { CatTipoDispositivo } from 'src/entities/CatTipoDispositivo';
import { TrackcamConfig } from 'src/entities/TrackcamConfig';

/**
 * GPS: Instalación → Dispositivo → UltimaPosicion (solo si es de esta vigencia).
 * Paneles: PanelAlarma + UltimoEventoAlarma (sin telemetría UltimaPosicion).
 */
export function applyMonitoreoListJoins(
  qb: SelectQueryBuilder<Instalaciones>,
): void {
  qb.innerJoin('i.idCliente2', 'c')
    .innerJoin('i.idProducto2', 'p')
    .leftJoin('i.idDispositivo2', 'd')
    .leftJoin(CatTipoDispositivo, 'td', 'td.id = d.idTipoDispositivo')
    .leftJoin('d.idMarca2', 'marDisp')
    .leftJoin('d.idModelo2', 'modDisp')
    // Una última posición anterior a la instalación es de otra vigencia (§6).
    .leftJoin('d.ultimaPosicion', 'up', 'up.fechaHora >= i.vigenteDesde')
    .leftJoin(
      TrackcamConfig,
      'tc',
      'tc.idDispositivo = d.id',
    )
    .leftJoin(
      PanelAlarma,
      'pa',
      'pa.idDispositivo = d.id',
    )
    .leftJoin(UltimoEventoAlarma, 'uea', 'uea.idPanel = d.id')
    .leftJoin(
      Vehiculos,
      'v',
      'v.idProducto = i.idProducto AND v.idCliente = i.idCliente',
    )
    .leftJoin(CatMarcas, 'marVeh', 'marVeh.id = v.idMarcaVehiculo')
    .leftJoin(CatModelos, 'modVeh', 'modVeh.id = v.idModeloVehiculo')
    .leftJoin(
      Activos,
      'a',
      'a.idProducto = i.idProducto AND a.idCliente = i.idCliente',
    )
    .leftJoin(
      Inmuebles,
      'inm',
      'inm.idProducto = i.idProducto AND inm.idCliente = i.idCliente',
    )
    .leftJoin(
      Personas,
      'per',
      'per.idProducto = i.idProducto AND per.idCliente = i.idCliente',
    );
}

export function applyMonitoreoListSelect(
  qb: SelectQueryBuilder<Instalaciones>,
): void {
  qb.select([
    'i.id AS idInstalacion',
    'i.idCliente AS idCliente',
    'i.idDispositivo AS idDispositivo',
    'i.idProducto AS idProducto',
    'p.idTipoProducto AS idTipoProducto',
    // Foto del vehículo, activo o persona (S3); null si no tiene.
    'COALESCE(v.foto, a.foto, per.foto) AS imagenProducto',
    "CONCAT_WS(' ', c.nombre, c.apellidoPaterno, c.apellidoMaterno) AS nombreCompletoCliente",

    'v.placa AS placaVehiculo',
    'v.numeroEconomico AS ecoVehiculo',
    'v.color AS colorVehiculo',
    'v.numeroSerie AS numeroSerieVehiculo',
    'v.anio AS anioVehiculo',
    'marVeh.nombre AS marcaVehiculo',
    'modVeh.nombre AS modeloVehiculo',

    'CAST(d.imei AS CHAR) AS imeiDispositivo',
    'd.eco AS ecoDispositivo',
    'd.numeroSerie AS numeroSerieDispositivo',
    'd.camara AS camara',
    'd.idTipoDispositivo AS idTipoDispositivo',
    'td.codigo AS codigoTipoDispositivo',
    'td.nombre AS nombreTipoDispositivo',
    'marDisp.nombre AS marcaDispositivo',
    'modDisp.nombre AS modeloDispositivo',
    'modDisp.camara AS modeloCamara',
    'modDisp.camaraEnVivo AS modeloCamaraEnVivo',
    'modDisp.paroMotor AS modeloParoMotor',
    'i.fotos AS instFotos',
    'i.camaraEnVivo AS instCamaraEnVivo',
    'i.paroMotor AS instParoMotor',
    'i.configCamaraApp AS instConfigCamaraApp',
    'i.configPanelApp AS instConfigPanelApp',
    'i.geocercasApp AS instGeocercasApp',

    'tc.canal1Activo AS canal1Activo',
    'tc.canal2Activo AS canal2Activo',
    'tc.canal3Activo AS canal3Activo',
    'tc.canal4Activo AS canal4Activo',

    'p.estatus AS estatusProducto',
    'pa.estatus AS estatusPanel',
    'pa.ultimoHeartbeat AS ultimoHeartbeatPanel',

    'a.descripcion AS descripcionActivo',
    'per.nombre AS nombrePersona',
    'per.foto AS fotoPersona',
    'inm.inmueble AS inmueble',
    'inm.lat AS latInmueble',
    'inm.lng AS lngInmueble',

    'up.id AS upId',
    'CAST(up.imei AS CHAR) AS upImei',
    'up.lat AS upLat',
    'up.lng AS upLng',
    // Fuera de geocerca (8) solo mientras el vehículo tenga una geocerca activa
    // ligada: al desactivarla o quitarla no espera a la siguiente posición.
    // Sin ella, Movimiento (1) o Detenido (0) según la velocidad.
    `CASE WHEN up.estado = 8 AND NOT EXISTS (
       SELECT 1 FROM ProductosGeocerca pgx
         JOIN Geocercas gx ON gx.Id = pgx.IdGeocerca AND gx.Estatus = 1
        WHERE pgx.IdProducto = i.idProducto AND pgx.Estatus = 1)
     THEN (CASE WHEN up.velocidad > 0 THEN 1 ELSE 0 END) ELSE up.estado END AS upEstado`,
    'up.fechaHora AS upFechaHora',
    'up.velocidad AS upVelocidad',
    'up.direccion AS upDireccion',
    'up.odometro AS upOdometro',
    'up.ignicion AS upIgnicion',
    'up.alarma1 AS upAlarma1',
    'up.alarma2 AS upAlarma2',
    'up.energia AS upEnergia',
    'up.idEvento AS upIdEvento',
    'up.idFoto AS upIdFoto',
    'up.fhRegistro AS upFhRegistro',
    'up.bateria AS upBateria',
    'up.alimentacion AS upAlimentacion',
    'up.gps AS upGps',
    'up.gsm AS upGsm',
    'up.movimiento AS upMovimiento',
    'up.combustible AS upCombustible',
    'up.detenidoDesde AS upDetenidoDesde',
    'up.fuentePosicion AS upFuentePosicion',
    'up.radioM AS upRadioM',

    'uea.id AS ueaId',
    'uea.idEventoAlarma AS ueaIdEventoAlarma',
    'uea.codigoSia AS ueaCodigoSia',
    'uea.tipoEvento AS ueaTipoEvento',
    'uea.zona AS ueaZona',
    'uea.codigoUsuario AS ueaCodigoUsuario',
    'uea.nombreDispositivo AS ueaNombreDispositivo',
    'uea.severidad AS ueaSeveridad',
    'uea.recibidoEn AS ueaRecibidoEn',
    'uea.esRestauracion AS ueaEsRestauracion',
  ]);
  // Nombres que les pusieron en Next a la zona y al código de usuario (docs/paneles-gestion.md).
  qb.addSelect(
    '(SELECT pz.Nombre FROM PanelZonas pz WHERE pz.IdPanel = uea.IdPanel AND pz.Zona = uea.Zona AND pz.Estatus = 1)',
    'ueaZonaNombreNext',
  );
  qb.addSelect(
    '(SELECT pu.Nombre FROM PanelUsuariosCodigo pu WHERE pu.IdPanel = uea.IdPanel AND pu.Codigo = uea.CodigoUsuario AND pu.Estatus = 1)',
    'ueaUsuarioNombre',
  );
  // Paneles (inmuebles): armado y alarma derivados de EventoAlarma (solo se evalúan para inmuebles).
  qb.addSelect(`CASE WHEN p.idTipoProducto = 3 THEN ${sqlArmadoPanel('d.Id')} END`, 'panelArmado');
  qb.addSelect(`CASE WHEN p.idTipoProducto = 3 THEN ${sqlAlarmaPanel('d.Id')} END`, 'panelAlarma');
  qb.addSelect(`CASE WHEN p.idTipoProducto = 3 THEN ${sqlHorarioPanel('d.Id')} END`, 'panelHorario');
}
