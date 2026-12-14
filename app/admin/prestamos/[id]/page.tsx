'use client';

/**
 * Expediente de un crédito. La vista real es `DetallePrestamoModal` — la
 * misma que abren el listado, el expediente del cliente y archivados—, así
 * que esta ruta la monta directamente en vez de mantener una copia de la
 * vista que se desincronizaba (sin corrección de cuotas ni gestión de ruta).
 * Al cerrar se vuelve al listado de créditos.
 *
 * `?editar=1` abre el modal de edición directo: es adonde llegan las rutas
 * `…/editar` legacy, que ya no tienen página propia.
 */
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal';

export default function PrestamoDetallePage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = params?.id as string | undefined;

  if (!id) return null;

  return (
    <DetallePrestamoModal
      id={id}
      abrirEdicion={searchParams.get('editar') === '1'}
      onClose={() => router.push('/prestamos')}
    />
  );
}
