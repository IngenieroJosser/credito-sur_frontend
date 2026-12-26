'use client'

import { codigoDeError, estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { useState, useEffect, useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { useNotification } from '@/components/providers/NotificationProvider'
import Portal from '@/components/ui/Portal'
import { clientesService, CrearClienteDto, Cliente } from '@/services/clientes-service'
import MediaUpload from '@/components/ui/MediaUpload'
import FieldLabel from '@/components/ui/FieldLabel'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'

import { resolveMediaUrl } from '@/lib/utils'

import { UploadResponse } from '@/services/upload-service'

interface NuevoClienteModalProps {
  onClose: () => void
  /**
   * Siempre recibe un `Cliente` completo, tambien sin conexion.
   *
   * Antes no era verdad y las dos llamadas lo tapaban con un cast. Arreglado en el
   * productor en vez de repartir la duda entre los cuatro consumidores:
   *
   *  - Al CREAR, `clientesService.crear` ya devuelve un `Cliente` completo en las dos
   *    ramas: online el del servidor, y sin conexion uno optimista con id temporal.
   *  - Al EDITAR se parte del cliente que ya se tenia, asi que sale completo aunque
   *    `actualizar` devuelva `null` (su rama offline lo hace).
   *  - En el catch propio del modal se arman los campos que faltaban con los mismos
   *    valores por omision que usa el servicio.
   *
   * El id puede ser temporal (`temp-<timestamp>`), y eso es a proposito: es lo que el
   * remapeo de `idRemap.ts` reconoce para reenlazar un credito creado sin conexion con
   * el cliente que tambien se creo sin conexion. Ese catch acuñaba `offline-...`, que
   * NO coincide con `TEMP_ID_RE`, asi que el credito se habria sincronizado con un
   * `clienteId` inexistente.
   */
  onClienteCreado: (cliente: Cliente) => void
  cliente?: Cliente | null
  esEdicion?: boolean
}

import { useAuth } from '@/hooks/useAuth'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { useBorradorDeFormulario } from '@/hooks/useBorradorDeFormulario'
import { EstadoAprobacion } from '@/types/enums'
import { NivelRiesgo } from '@/types/enums'

import { BARRA_DE_ARRASTRE, FONDO_HOJA_MODAL } from '@/lib/ui/hoja-modal'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';

/**
 * Estilo unico de los campos del formulario.
 *
 * Antes cada campo repetia la clase entera, y todos llevaban `focus:ring-0`,
 * que borra el indicador de foco: navegando con el teclado no se veia en que
 * campo estabas. Ahora el campo enfocado se marca con el azul de la marca.
 */
const CLASE_CAMPO =
  'w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-medium text-slate-900 transition-colors placeholder:text-slate-400 focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/20'

/** Un archivo del cliente, derivado de lo que `Cliente.archivos` ya declara. */
type ArchivoDeCliente = NonNullable<Cliente['archivos']>[number]

type ArchivosOriginales = {
  fotoPerfil: ArchivoDeCliente | null
  documentoFrente: ArchivoDeCliente | null
  documentoReverso: ArchivoDeCliente | null
  comprobanteDomicilio: ArchivoDeCliente | null
}

/**
 * El formulario en blanco.
 *
 * `useBorradorDeFormulario` lo compara con lo guardado para no restaurar —ni
 * avisar de— un borrador que en realidad esta vacio.
 */
const FORMULARIO_VACIO = {
  dni: '',
  nombres: '',
  apellidos: '',
  telefono: '',
  correo: '',
  direccion: '',
  referencia: '',
  referencia1Nombre: '',
  referencia1Telefono: '',
  referencia2Nombre: '',
  referencia2Telefono: '',
  enListaNegra: false,
}

export default function NuevoClienteModal({
  onClose,
  onClienteCreado,
  cliente = null,
  esEdicion = false,
}: NuevoClienteModalProps) {
  const { showNotification } = useNotification()
  const { user: currentUser } = useAuth()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const mouseDownTargetRef = useRef<EventTarget | null>(null)
  const [formulario, setFormulario] = useState({
    dni: cliente?.dni || '',
    nombres: cliente?.nombres || '',
    apellidos: cliente?.apellidos || '',
    telefono: cliente?.telefono || '',
    correo: cliente?.correo || '',
    direccion: cliente?.direccion || '',
    referencia: cliente?.referencia || '',
    referencia1Nombre: cliente?.referencia1Nombre || '',
    referencia1Telefono: cliente?.referencia1Telefono || '',
    referencia2Nombre: cliente?.referencia2Nombre || '',
    referencia2Telefono: cliente?.referencia2Telefono || '',
    enListaNegra: cliente?.enListaNegra || false,
  })
  // Motivo de la restricción: solo se exige al AGREGAR a la lista negra;
  // quitarla no lo necesita. El backend lo guarda en `razonListaNegra`.
  const [razonListaNegra, setRazonListaNegra] = useState('')
  // Cliente activo que ya tiene esta cédula: el servidor lo rechaza con 409,
  // pero avisar aquí evita el viaje y el conflicto de sincronización.
  const [dniDuplicado, setDniDuplicado] = useState<Cliente | null>(null)
  const [verificandoDocumento, setVerificandoDocumento] = useState(false)

  /**
   * Lo escrito sobrevive a una recarga.
   *
   * Este es EXACTAMENTE el caso para el que se escribio
   * `useBorradorDeFormulario`: su propio comentario habla del movil que gira y
   * del navegador que descarta la pestaña, y de volver a escribir la cedula y
   * la direccion de alguien que esta esperando de pie. Lo tenia 1 de 15
   * formularios largos, y no este, que es el del cobrador en la calle.
   *
   * Solo al CREAR. Restaurar un borrador encima de un cliente que se esta
   * editando pondria los datos de otra persona sobre los suyos, que es peor
   * que perder lo escrito.
   */
  const borrador = useBorradorDeFormulario(
    'cliente-nuevo-modal',
    formulario,
    FORMULARIO_VACIO,
  )
  const [borradorAvisado, setBorradorAvisado] = useState(false)

  useEffect(() => {
    if (esEdicion || !borrador.recuperado || borradorAvisado) return
    setFormulario(borrador.recuperado)
    setBorradorAvisado(true)
    showNotification(
      'success',
      'Se recupero lo que habias escrito. Las fotos si hay que volver a subirlas.',
    )
  }, [esEdicion, borrador.recuperado, borradorAvisado, showNotification])

  const [archivosCargados, setArchivosCargados] = useState<{
    fotoPerfil: UploadResponse | null
    documentoFrente: UploadResponse | null
    documentoReverso: UploadResponse | null
    comprobanteDomicilio: UploadResponse | null
  }>({
    fotoPerfil: null,
    documentoFrente: null,
    documentoReverso: null,
    comprobanteDomicilio: null,
  })

  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  const { capa } = useModalDialog({
    onClose: onClose,
  })

  /* State for existing files in edit mode */
  const [existingFiles, setExistingFiles] = useState<{
    fotoPerfil: string | null
    documentoFrente: string | null
    documentoReverso: string | null
    comprobanteDomicilio: string | null
  }>({
    fotoPerfil: null,
    documentoFrente: null,
    documentoReverso: null,
    comprobanteDomicilio: null,
  })

  // Guardar archivos originales que NO se pierden al limpiar estado
  const [archivosOriginales, setArchivosOriginales] = useState<{
    // Lo que se guarda es el ARCHIVO del cliente tal como lo devuelve la API: el tipo se
    // DERIVA de `Cliente.archivos`, que ya lo declara, en vez de repetirlo o dejarlo en
    // `any`. Se guardan para no perderlos al limpiar el formulario.
    fotoPerfil: ArchivoDeCliente | null
    documentoFrente: ArchivoDeCliente | null
    documentoReverso: ArchivoDeCliente | null
    comprobanteDomicilio: ArchivoDeCliente | null
  }>({
    fotoPerfil: null,
    documentoFrente: null,
    documentoReverso: null,
    comprobanteDomicilio: null,
  })

  useEffect(() => {
    if (esEdicion && cliente?.id) {
      // Evitar recargas si ya tenemos los datos y el ID no ha cambiado
      if (archivosOriginales.fotoPerfil || archivosOriginales.documentoFrente) {
        // Ya cargado, opcionalmente podrías comparar IDs
      }

      clientesService
        .obtenerPorId(cliente.id)
        .then((fullClient) => {
          if (fullClient.archivos) {
            const newExisting = { ...existingFiles }
            const newOriginales: ArchivosOriginales = {
              fotoPerfil: null,
              documentoFrente: null,
              documentoReverso: null,
              comprobanteDomicilio: null,
            }

            let changed = false
            fullClient.archivos.forEach((file) => {
              const url = file.url || file.path || file.ruta
              if (!url) return
              const fullUrl = resolveMediaUrl(url)

              changed = true
              if (file.tipoContenido === 'FOTO_PERFIL') {
                newExisting.fotoPerfil = fullUrl
                newOriginales.fotoPerfil = file
              }
              if (file.tipoContenido === 'DOCUMENTO_IDENTIDAD_FRENTE') {
                newExisting.documentoFrente = fullUrl
                newOriginales.documentoFrente = file
              }
              if (file.tipoContenido === 'DOCUMENTO_IDENTIDAD_REVERSO') {
                newExisting.documentoReverso = fullUrl
                newOriginales.documentoReverso = file
              }
              if (file.tipoContenido === 'COMPROBANTE_DOMICILIO') {
                newExisting.comprobanteDomicilio = fullUrl
                newOriginales.comprobanteDomicilio = file
              }
            })

            if (changed) {
              setExistingFiles(newExisting)
              setArchivosOriginales(newOriginales)
            }
          }
        })
        .catch((err) => console.error('Error fetching full client details:', err))
    }
  }, [esEdicion, cliente?.id]) // Usar ID como dependencia para mayor estabilidad

  /*
   * La cédula se valida contra la lista antes de crear: el backend ya
   * responde 409, pero el cobrador offline se enteraba por el conflicto de
   * sincronización, que parece un fallo del sistema y no un duplicado.
   * Sin conexión la consulta falla y se deja pasar: la cola offline y el
   * 409 del servidor siguen siendo la red de seguridad.
   */
  const buscarDuplicadoPorDocumento = async (dni: string): Promise<Cliente | null> => {
    if (esEdicion || !/^\d{6,10}$/.test(dni)) return null
    try {
      const encontrados = await clientesService.buscarClientes(dni, { limit: 10 })
      return encontrados.find((c) => c.dni === dni && !c.eliminadoEn) ?? null
    } catch {
      return null
    }
  }

  const verificarDocumento = async () => {
    const dni = formulario.dni.trim()
    setVerificandoDocumento(true)
    try {
      setDniDuplicado(await buscarDuplicadoPorDocumento(dni))
    } finally {
      setVerificandoDocumento(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    // El form es noValidate: el aviso por campos vacíos lo da la app, no la
    // burbuja nativa del navegador.
    if (
      !formulario.dni.trim() ||
      !formulario.nombres.trim() ||
      !formulario.apellidos.trim() ||
      !formulario.telefono.trim() ||
      !formulario.direccion.trim()
    ) {
      showNotification(
        'warning',
        'Completa los campos obligatorios: documento, nombres, apellidos, teléfono y dirección.',
        'Faltan datos',
      )
      return
    }

    // Última verificación antes de enviar: el blur puede no haberse disparado.
    if (!esEdicion) {
      const duplicado = dniDuplicado ?? (await buscarDuplicadoPorDocumento(formulario.dni.trim()))
      if (duplicado) {
        showNotification(
          'warning',
          `Ya existe un cliente con el documento ${duplicado.dni}: ${duplicado.nombres} ${duplicado.apellidos} (${duplicado.codigo}).`,
          'Cliente duplicado',
        )
        setDniDuplicado(duplicado)
        return
      }
    }

    // La lista negra no viaja en la edición del cliente (el backend la
    // descarta en PUT): se aplica por su propio endpoint, que exige motivo
    // y queda auditado. Si se va a activar hay que justificarlo aquí.
    const activaListaNegra =
      esEdicion && !!cliente?.id && formulario.enListaNegra && !cliente.enListaNegra
    if (activaListaNegra && razonListaNegra.trim().length < 10) {
      showNotification(
        'warning',
        'Escribe el motivo de la restricción (mínimo 10 caracteres) para agregar al cliente a la lista negra.',
        'Falta el motivo',
      )
      return
    }

    setIsSubmitting(true)

    // Preparar arreglo de archivos
    const archivos = []
    const mapeoArchivos = [
      { key: 'fotoPerfil', tipo: 'FOTO_PERFIL' },
      { key: 'documentoFrente', tipo: 'DOCUMENTO_IDENTIDAD_FRENTE' },
      { key: 'documentoReverso', tipo: 'DOCUMENTO_IDENTIDAD_REVERSO' },
      { key: 'comprobanteDomicilio', tipo: 'COMPROBANTE_DOMICILIO' },
    ]

    for (const map of mapeoArchivos) {
      // Primero verificar si hay un archivo nuevo cargado
      const upload = archivosCargados[map.key as keyof typeof archivosCargados]
      if (upload) {
        // Archivo NUEVO subido
        archivos.push({
          tipoContenido: map.tipo,
          tipoArchivo: upload.mimetype,
          nombreOriginal: upload.originalName || upload.filename,
          nombreAlmacenamiento: upload.publicId || upload.filename,
          ruta: upload.publicId || upload.filename,
          // El backend devuelve `path: result.url`, asi que `path` ES la url.
          // `UploadResponse` no tiene campo `url`: ese respaldo nunca se alcanzaba.
          url: upload.path,
          tamanoBytes: upload.size,
        })
      } else if (esEdicion && archivosOriginales[map.key as keyof typeof archivosOriginales]) {
        // Archivo EXISTENTE que NO se cambió (usar archivosOriginales que no se limpian)
        const archivoOriginal = archivosOriginales[map.key as keyof typeof archivosOriginales]
        if (archivoOriginal) {
          archivos.push({
            // Los `?? ''`: el archivo que devuelve la API los trae opcionales y el DTO de
            // creacion los pide obligatorios (son columnas NO nulables de `Multimedia`).
            // Con `any` esa diferencia no se veia y un archivo incompleto fallaba al guardar.
            tipoContenido: archivoOriginal.tipoContenido ?? '',
            tipoArchivo: archivoOriginal.tipoArchivo ?? '',
            nombreOriginal: archivoOriginal.nombreOriginal ?? '',
            nombreAlmacenamiento: archivoOriginal.nombreAlmacenamiento,
            ruta: archivoOriginal.ruta,
            url: archivoOriginal.url,
            tamanoBytes: archivoOriginal.tamanoBytes,
          })
        }
      }
    }

    const payload: CrearClienteDto = {
      dni: formulario.dni,
      nombres: formulario.nombres,
      apellidos: formulario.apellidos,
      telefono: formulario.telefono,
      correo: formulario.correo || undefined,
      direccion: formulario.direccion || undefined,
      referencia: formulario.referencia || undefined,
      referencia1Nombre: formulario.referencia1Nombre || undefined,
      referencia1Telefono: formulario.referencia1Telefono || undefined,
      referencia2Nombre: formulario.referencia2Nombre || undefined,
      referencia2Telefono: formulario.referencia2Telefono || undefined,
      creadoPorId: esEdicion ? undefined : currentUser?.id || undefined,
    }

    if (archivos.length > 0) {
      payload.archivos = archivos
    }

    // Control de conflictos: al editar, mandamos la versión que cargamos. Si el
    // servidor tiene una más nueva (otro editó mientras tanto / edición offline
    // desincronizada), el backend rechaza como conflicto en vez de sobrescribir.
    if (esEdicion && cliente && cliente.version != null) {
      payload.version = cliente.version
    }

    try {
      // `actualizar` devuelve null sin conexion (ver clientes-service): en ese
      // caso la pantalla se queda con lo que el formulario ya tenia.
      let resultado: Cliente | null

      if (esEdicion && cliente?.id) {
        // Enviar archivos junto con los datos al actualizar
        resultado = await clientesService.actualizar(cliente.id, payload)
      } else {
        resultado = await clientesService.crear(payload)
      }

      // La restricción de crédito va por sus endpoints propios: el alta
      // exige motivo, cambia el nivel de riesgo a LISTA_NEGRA y bloquea
      // créditos nuevos; la baja recalcula el riesgo real del cliente.
      // Si falla, los datos del cliente ya quedaron guardados: se avisa
      // aparte en vez de perder el cambio en silencio.
      if (esEdicion && cliente?.id) {
        const estabaEnLista = cliente.enListaNegra || false
        try {
          if (formulario.enListaNegra && !estabaEnLista) {
            await clientesService.agregarListaNegra(cliente.id, {
              razon: razonListaNegra.trim(),
              agregadoPorId: currentUser?.id || '',
            })
          } else if (!formulario.enListaNegra && estabaEnLista) {
            await clientesService.removerListaNegra(cliente.id)
          }
        } catch (listaNegraError) {
          console.error('[NuevoClienteModal] Lista negra:', listaNegraError)
          showNotification(
            'warning',
            'Los datos del cliente se guardaron, pero la lista negra no se actualizó. Vuelve a intentarlo.',
            'Lista negra',
          )
        }
      }

      /*
       * El aviso dice qué pasa DESPUÉS, no solo que se envió.
       *
       * Un cliente recién creado no tiene ruta: en este sistema la ruta la
       * lleva el crédito (`Prestamo.rutaId`) y `AsignacionRuta` se deriva de
       * los créditos (ver `sincronizar-asignaciones.ts`). Y las listas del
       * cobrador y del supervisor filtran por asignación activa.
       *
       * Resultado: quien lo crea no lo vuelve a ver en su lista, y lo normal
       * es pensar que no se guardó y crearlo otra vez. Esto lo dice antes de
       * que pase.
       */
      if (!resultado || resultado.id.startsWith('temp-')) {
        showNotification(
          'info',
          'Los datos se guardaron en este dispositivo. Se enviarán automáticamente cuando vuelva la conexión.',
          'Pendiente de sincronización',
        )
      } else {
        showNotification(
          'success',
          esEdicion
            ? 'El cliente ha sido actualizado exitosamente'
            : 'Solicitud enviada. El cliente entra a tu ruta cuando se le cree ' +
              'el crédito: hasta entonces no sale en tu lista.',
          esEdicion ? 'Cliente Actualizado' : 'Solicitud Enviada',
        )
      }

      // Al EDITAR se parte del cliente que ya se tenia, asi el objeto sale completo
      // aunque `actualizar` haya devuelto `null` (su rama offline lo hace). Al CREAR,
      // `clientesService.crear` siempre devuelve un `Cliente` completo —tambien sin
      // conexion, con un id temporal—, asi que basta con el.
      //
      // Precedencia: lo que ya habia, encima lo que el usuario escribio, encima lo que
      // respondio el servidor.
      onClienteCreado(
        esEdicion && cliente
          ? { ...cliente, ...formulario, ...(resultado ?? {}) }
          : { ...formulario, ...resultado! },
      )
      borrador.limpiar()
      onClose()
    } catch (error) {
      console.error('[NuevoClienteModal] Error:', error)

      // Si el servicio no pudo manejar el modo offline automáticamente (ej. navigator.onLine es true pero falló)
      // o si queremos asegurar que se guarde localmente ante cualquier error de conexión
      const isNetworkError =
        !navigator.onLine || estadoDeError(error) === 0 || codigoDeError(error) === 'ERR_NETWORK'

      if (isNetworkError) {
        try {
          const { enqueueClienteCreate, enqueueClienteUpdate } =
            await import('@/lib/offline/offlineQueue')

          if (esEdicion && cliente?.id) {
            // El `{ ...payload }` no es adorno: la cola recibe `Record<string, unknown>` y
            // una interfaz no es asignable a eso (no tiene indice), pero un objeto literal
            // si. Es lo que el `as any` tapaba.
            await enqueueClienteUpdate(
              cliente.id,
              { ...payload },
              `${formulario.nombres} ${formulario.apellidos}`,
            )
          } else {
            await enqueueClienteCreate(
              { ...payload },
              `${formulario.nombres} ${formulario.apellidos}`,
            )
          }

          showNotification(
            'warning',
            'Sin conexión con el servidor. La operación se guardó localmente y se enviará automáticamente al reconectar.',
            'Modo Offline',
          )

          onClienteCreado({
            ...formulario,
            // `temp-<timestamp>`, NO `offline-...`. El remapeo de ids temporales solo
            // reconoce ese formato (`TEMP_ID_RE = /^temp-(loan-)?\d{10,}$/i` en
            // `idRemap.ts`), y es el que reenlaza un credito creado sin conexion contra
            // un cliente tambien creado sin conexion. Con `offline-...` el credito se
            // habria sincronizado con un `clienteId` que no existe: exactamente el fallo
            // que ese remapeo existe para evitar.
            id: `temp-${Date.now()}`,
            codigo: 'OFFLINE',
            estadoAprobacion: EstadoAprobacion.PENDIENTE,
            creadoEn: toBogotaDateTimeOffsetIso(new Date()),
            // Los tres que faltaban para que el objeto sea un `Cliente` de verdad, con
            // los mismos valores que pone la rama offline del servicio. Con esto el cast
            // de abajo se va y el tipo del prop deja de prometer de mas.
            nivelRiesgo: NivelRiesgo.VERDE,
            puntaje: 0,
            actualizadoEn: toBogotaDateTimeOffsetIso(new Date()),
            // El cast se queda: `onClienteCreado` promete un `Cliente` completo y este
            // objeto es el formulario mas un id local, porque sin conexion el servidor no
            // devolvio nada. Cambiar el tipo destapa que los cuatro consumidores meten el
            // objeto en una lista de `Cliente` y leen `.id`, y arreglarlo pide decidir que
            // hacen esas pantallas con una creacion que quedo en la cola. Ver la nota
            // completa en el tipo del prop, arriba.
          })

          borrador.limpiar()
          onClose()
          return
        } catch (queueError) {
          console.error('[NuevoClienteModal] Falló el guardado en cola:', queueError)
        }
      }

      if (estadoDeError(error) === 409) {
        showNotification(
          'warning',
          mensajeDeError(error, `Ya existe un cliente con el documento: ${formulario.dni}`),
          'Conflicto de Datos',
        )
      } else {
        showNotification(
          'error',
          mensajeDeError(error, 'No se pudo procesar la solicitud del cliente'),
          'Error Interno',
        )
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Portal>
      <div
        className={`${FONDO_HOJA_MODAL} bg-slate-900/50 md:backdrop-blur-sm animate-in fade-in duration-200`}
        style={{ zIndex: capa }}
        onMouseDown={(e) => {
          mouseDownTargetRef.current = e.target
        }}
        onMouseUp={(e) => {
          if (e.target === e.currentTarget && mouseDownTargetRef.current === e.currentTarget) {
            onClose()
          }
          mouseDownTargetRef.current = null
        }}
      >
        <div
          className="flex w-full max-w-4xl max-h-[90vh] flex-col overflow-hidden rounded-t-2xl max-h-[100dvh] pb-[env(safe-area-inset-bottom)] sm:rounded-2xl sm:max-h-[90dvh] sm:pb-0 border border-slate-200 bg-white shadow-2xl animate-in zoom-in-95 duration-200"
          onClick={(e) => e.stopPropagation()}
        >
          {/* La barra que indica «esto se cierra hacia abajo». Solo en móvil. */}
          <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
          {/* Cabecera sobria: un rótulo gris sobre el título, como en el resto
              de modales de gestión. Va fuera del área que se desplaza para que
              el título siga a la vista al bajar por el formulario, que es largo. */}
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 px-6 py-4 md:px-8">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Gestión de clientes
              </p>
              <h3 className="text-lg font-bold text-slate-900">
                {esEdicion ? 'Editar cliente' : 'Nuevo cliente'}
              </h3>
            </div>
            <BotonCerrarModal onClose={onClose} />
          </div>

          <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6 md:p-8">
              {/* Datos personales */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="mb-4 text-xs font-bold uppercase tracking-wider text-slate-500">
                  Datos personales
                </p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-cc-o-documento" required>CC o Documento</FieldLabel>
                    <input
                      id="nuevoclientemodal-cc-o-documento"
                      type="text"
                      inputMode="numeric"
                      value={formulario.dni}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '')
                        setFormulario((prev) => ({ ...prev, dni: val }))
                        if (dniDuplicado) setDniDuplicado(null)
                      }}
                      onBlur={verificarDocumento}
                      className={CLASE_CAMPO}
                      placeholder="Solo números"
                      required
                    />
                    {dniDuplicado && (
                      <p className="mt-1.5 text-xs font-semibold text-rose-600">
                        Ya existe {dniDuplicado.nombres} {dniDuplicado.apellidos} con este documento ({dniDuplicado.codigo}).
                      </p>
                    )}
                    {!dniDuplicado && verificandoDocumento && (
                      <p className="mt-1.5 text-xs text-slate-400">Verificando documento…</p>
                    )}
                  </div>
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-telefono" required>Teléfono</FieldLabel>
                    <input
                      id="nuevoclientemodal-telefono"
                      type="text"
                      inputMode="numeric"
                      value={formulario.telefono}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '')
                        setFormulario((prev) => ({ ...prev, telefono: val }))
                      }}
                      className={CLASE_CAMPO}
                      placeholder="Solo números"
                      required
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-nombres" required>Nombres</FieldLabel>
                    <input
                      id="nuevoclientemodal-nombres"
                      value={formulario.nombres}
                      onChange={(e) =>
                        setFormulario((prev) => ({ ...prev, nombres: e.target.value }))
                      }
                      className={CLASE_CAMPO}
                      required
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-apellidos" required>Apellidos</FieldLabel>
                    <input
                      id="nuevoclientemodal-apellidos"
                      value={formulario.apellidos}
                      onChange={(e) =>
                        setFormulario((prev) => ({ ...prev, apellidos: e.target.value }))
                      }
                      className={CLASE_CAMPO}
                      required
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-correo-opcional">Correo (Opcional)</FieldLabel>
                    <input
                      id="nuevoclientemodal-correo-opcional"
                      type="email"
                      value={formulario.correo}
                      onChange={(e) =>
                        setFormulario((prev) => ({ ...prev, correo: e.target.value }))
                      }
                      className={CLASE_CAMPO}
                      placeholder="correo@dominio.com"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="nuevoclientemodal-direccion" required>Dirección</FieldLabel>
                    <input
                      id="nuevoclientemodal-direccion"
                      value={formulario.direccion}
                      onChange={(e) =>
                        setFormulario((prev) => ({ ...prev, direccion: e.target.value }))
                      }
                      className={CLASE_CAMPO}
                      placeholder="Dirección del cliente"
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                {/*
                  * Esto encabeza una SECCIÓN, no un campo. Era un `<label>`
                  * sin nada que etiquetar: un lector de pantalla lo anunciaba
                  * como el nombre de un control inexistente.
                  */}
                <p className="mb-1 block text-sm font-bold text-slate-700">
                  Referencias Personales
                </p>
                <p className="text-xs text-slate-400 mb-4">
                  Opcional: nombre completo y teléfono de cada referencia
                </p>

                {/* Referencia 1 */}
                <div className="mb-4">
                  <p className="text-xs font-black text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-black flex items-center justify-center">
                      1
                    </span>
                    Referencia Personal 1
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel htmlFor="nuevoclientemodal-nombre-completo" className="text-xs text-slate-500 mb-1">
                        Nombre Completo
                      </FieldLabel>
                      <input
                        id="nuevoclientemodal-nombre-completo"
                        value={formulario.referencia1Nombre}
                        onChange={(e) =>
                          setFormulario((prev) => ({ ...prev, referencia1Nombre: e.target.value }))
                        }
                        className={CLASE_CAMPO}
                        placeholder="Ej: María López"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="nuevoclientemodal-telefono-2" className="text-xs text-slate-500 mb-1">
                        Teléfono
                      </FieldLabel>
                      <input
                        id="nuevoclientemodal-telefono-2"
                        type="text"
                        inputMode="numeric"
                        value={formulario.referencia1Telefono}
                        onChange={(e) =>
                          setFormulario((prev) => ({
                            ...prev,
                            referencia1Telefono: e.target.value.replace(/\D/g, ''),
                          }))
                        }
                        className={CLASE_CAMPO}
                        placeholder="Ej: 3001234567"
                      />
                    </div>
                  </div>
                </div>

                {/* Referencia 2 */}
                <div>
                  <p className="text-xs font-black text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-orange-100 text-orange-700 text-[10px] font-black flex items-center justify-center">
                      2
                    </span>
                    Referencia Personal 2
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel htmlFor="nuevoclientemodal-nombre-completo-2" className="text-xs text-slate-500 mb-1">
                        Nombre Completo
                      </FieldLabel>
                      <input
                        id="nuevoclientemodal-nombre-completo-2"
                        value={formulario.referencia2Nombre}
                        onChange={(e) =>
                          setFormulario((prev) => ({ ...prev, referencia2Nombre: e.target.value }))
                        }
                        className={CLASE_CAMPO}
                        placeholder="Ej: Carlos Martínez"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="nuevoclientemodal-telefono-3" className="text-xs text-slate-500 mb-1">
                        Teléfono
                      </FieldLabel>
                      <input
                        id="nuevoclientemodal-telefono-3"
                        type="text"
                        inputMode="numeric"
                        value={formulario.referencia2Telefono}
                        onChange={(e) =>
                          setFormulario((prev) => ({
                            ...prev,
                            referencia2Telefono: e.target.value.replace(/\D/g, ''),
                          }))
                        }
                        className={CLASE_CAMPO}
                        placeholder="Ej: 3109876543"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {esEdicion && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  {/*
                   * Toda la fila es el control: con el dedo es más fácil
                   * apuntar a «Lista Negra + descripción» que al interruptor
                   * de 24px que había antes. `role="switch"` lo anuncia como
                   * lo que es, no como un botón cualquiera.
                   */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={formulario.enListaNegra}
                    onClick={() =>
                      setFormulario((prev) => ({ ...prev, enListaNegra: !prev.enListaNegra }))
                    }
                    className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-slate-700">Lista Negra</span>
                      <span className="block text-xs font-medium text-slate-500">
                        {formulario.enListaNegra
                          ? 'Activa: no se le pueden crear ni aprobar créditos'
                          : 'Activa o desactiva la restricción para este cliente'}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                        formulario.enListaNegra ? 'bg-rose-500' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                          formulario.enListaNegra ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>

                  {/* El motivo solo se pide al activar: es lo que queda
                      citado en el historial y en la auditoría. */}
                  {formulario.enListaNegra && !cliente?.enListaNegra && (
                    <div className="mt-3">
                      <label
                        htmlFor="motivo-lista-negra"
                        className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-500"
                      >
                        Motivo de la restricción
                      </label>
                      <textarea
                        id="motivo-lista-negra"
                        value={razonListaNegra}
                        onChange={(e) => setRazonListaNegra(e.target.value)}
                        rows={2}
                        minLength={10}
                        maxLength={500}
                        placeholder="Ej: cliente reportado como moroso reincidente por otra entidad"
                        className={CLASE_CAMPO}
                      />
                      <p className="mt-1 text-xs font-medium text-slate-400">
                        Mínimo 10 caracteres. Queda registrado quién lo agregó y cuándo.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Sección de Fotos */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Documentos y fotos (opcionales)
                  </h4>
                  <p className="mt-1 text-xs font-medium text-slate-400">
                    Formatos soportados: JPG, JPEG, PNG, WEBP. (Comprobante: también MP4, WEBM)
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <MediaUpload
                    label="Foto de Perfil"
                    accept="image/jpeg,image/png,image/webp"
                    maxSize={2}
                    existingUrl={existingFiles.fotoPerfil || undefined}
                    uploadMeta={{
                      dni: formulario.dni,
                      nombres: formulario.nombres,
                      apellidos: formulario.apellidos,
                      tipoContenido: 'FOTO_PERFIL',
                    }}
                    onChange={(file) => {
                      if (!file) {
                        setExistingFiles((prev) => ({ ...prev, fotoPerfil: null }))
                        setArchivosCargados((prev) => ({ ...prev, fotoPerfil: null }))
                        setArchivosOriginales((prev) => ({ ...prev, fotoPerfil: null }))
                      }
                    }}
                    onUploadComplete={(data) =>
                      setArchivosCargados((prev) => ({ ...prev, fotoPerfil: data }))
                    }
                  />

                  <MediaUpload
                    label="Documento Frente"
                    accept="image/jpeg,image/png,image/webp"
                    maxSize={5}
                    existingUrl={existingFiles.documentoFrente || undefined}
                    uploadMeta={{
                      dni: formulario.dni,
                      nombres: formulario.nombres,
                      apellidos: formulario.apellidos,
                      tipoContenido: 'DOCUMENTO_IDENTIDAD_FRENTE',
                    }}
                    onChange={(file) => {
                      if (!file) {
                        setExistingFiles((prev) => ({ ...prev, documentoFrente: null }))
                        setArchivosCargados((prev) => ({ ...prev, documentoFrente: null }))
                        setArchivosOriginales((prev) => ({ ...prev, documentoFrente: null }))
                      }
                    }}
                    onUploadComplete={(data) =>
                      setArchivosCargados((prev) => ({ ...prev, documentoFrente: data }))
                    }
                  />

                  <MediaUpload
                    label="Documento Reverso"
                    accept="image/jpeg,image/png,image/webp"
                    maxSize={5}
                    existingUrl={existingFiles.documentoReverso || undefined}
                    uploadMeta={{
                      dni: formulario.dni,
                      nombres: formulario.nombres,
                      apellidos: formulario.apellidos,
                      tipoContenido: 'DOCUMENTO_IDENTIDAD_REVERSO',
                    }}
                    onChange={(file) => {
                      if (!file) {
                        setExistingFiles((prev) => ({ ...prev, documentoReverso: null }))
                        setArchivosCargados((prev) => ({ ...prev, documentoReverso: null }))
                        setArchivosOriginales((prev) => ({ ...prev, documentoReverso: null }))
                      }
                    }}
                    onUploadComplete={(data) =>
                      setArchivosCargados((prev) => ({ ...prev, documentoReverso: data }))
                    }
                  />

                  <MediaUpload
                    label="Comprobante Domicilio"
                    accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                    maxSize={50}
                    existingUrl={existingFiles.comprobanteDomicilio || undefined}
                    uploadMeta={{
                      dni: formulario.dni,
                      nombres: formulario.nombres,
                      apellidos: formulario.apellidos,
                      tipoContenido: 'COMPROBANTE_DOMICILIO',
                    }}
                    onChange={(file) => {
                      if (!file) {
                        setExistingFiles((prev) => ({ ...prev, comprobanteDomicilio: null }))
                        setArchivosCargados((prev) => ({ ...prev, comprobanteDomicilio: null }))
                        setArchivosOriginales((prev) => ({ ...prev, comprobanteDomicilio: null }))
                      }
                    }}
                    onUploadComplete={(data) =>
                      setArchivosCargados((prev) => ({ ...prev, comprobanteDomicilio: data }))
                    }
                  />
                </div>
              </div>
            </div>

            {/* Los botones tampoco se desplazan: en un formulario largo obligaba
                a bajar hasta el final para encontrar el de guardar. */}
            <div className="flex shrink-0 gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 md:px-8">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="flex-1 rounded-xl border border-slate-300 bg-white py-3 font-bold text-slate-700 transition-all hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting || Boolean(dniDuplicado)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accion py-3 font-bold text-white shadow-lg shadow-accion/25 transition-all hover:bg-accion-fuerte active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-accion focus-visible:ring-offset-2 disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Procesando...
                  </>
                ) : esEdicion ? (
                  'Guardar cambios'
                ) : (
                  'Registrar cliente'
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Portal>
  )
}
