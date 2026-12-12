'use client';

/**
 * Expediente de un crédito. La vista real es `DetallePrestamoModal` — la
 * misma que abren el listado, el expediente del cliente y archivados—, así
 * que esta ruta la monta directamente en vez de mantener una copia de la
 * vista que se desincronizaba (sin corrección de cuotas ni gestión de ruta).
 * Al cerrar se vuelve al listado de créditos.
 */
import { useParams, useRouter } from 'next/navigation';
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal';

export default function PrestamoDetallePage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string | undefined;

  if (!id) return null;

  return (
    <DetallePrestamoModal
      id={id}
      onClose={() => router.push('/prestamos')}
    />
  );
}
