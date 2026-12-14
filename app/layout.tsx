import type { Metadata, Viewport } from "next";
import { Sora } from "next/font/google";
import "./globals.css";

import { NotificationProvider } from "@/components/providers/NotificationProvider";
import { NotificacionesProvider } from "@/components/providers/NotificacionesProvider";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import AvisosApp from "@/components/pwa/AvisosApp";
import OfflineIndicatorWrapper from "../components/offline/OfflineIndicatorWrapper";
import { Toaster } from "sonner";
import { TOAST_Z_INDEX } from "@/components/ui/Portal";
import ArmazonDeLaApp from "@/components/layout/ArmazonDeLaApp";

const sora = Sora({
  variable: "--font-setting",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Créditos del Sur | Sistema de Gestión",
  description: "Sistema profesional para gestión de créditos, préstamos y cobranzas",
  applicationName: "Créditos del Sur",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: "Créditos del Sur",
    description: "Sistema profesional para gestión de créditos, préstamos y cobranzas",
    type: "website",
    locale: "es_CO",
  },
};

//  Nueva exportación de viewport
export const viewport: Viewport = {
  themeColor: "#08557f",
  width: "device-width",
  initialScale: 1,
  /*
   * Sin `maximumScale`: el zoom de pinza se queda.
   *
   * Estaba en 1, que lo BLOQUEA. La razon de ponerlo suele ser el zoom
   * automatico de Safari en iOS al enfocar un campo de menos de 16px —medido:
   * 80 de 179 campos estaban por debajo—, pero taparlo asi le quita el zoom a
   * todo el mundo, incluido quien necesita agrandar para leer una cifra. La
   * causa se arregla en `globals.css`, que pone los campos a 16px en pantallas
   * tactiles.
   */
  // La app es de tema claro (todas las tarjetas son bg-white con textos oscuros).
  // Sin esto, un móvil con el SO en modo oscuro fuerza el foreground a casi
  // blanco y los textos sin color explícito quedan invisibles sobre las tarjetas.
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <head>
        <link rel="manifest" href="/manifest.json" />
        {/* Las siguientes líneas YA NO son necesarias, Next.js las inyecta:
        <meta name="theme-color" content="#08557f" />
        <meta name="viewport" content="width=device-width, initial-scale=1" /> 
        */}
      </head>
      <body className={`${sora.variable} antialiased`}>
        <NotificationProvider>
          <NotificacionesProvider>
            <ArmazonDeLaApp>{children}</ArmazonDeLaApp>
            <OfflineIndicatorWrapper />
            {/* Sonner trae z-index 999.999.999, menos que cualquier modal
                del sistema: sus avisos quedaban detras del modal desde el
                que se lanzaban. Se sube a la capa de avisos. */}
            <Toaster
              position="top-right"
              richColors
              closeButton
              mobileOffset={{ top: '5rem' }}
              style={{ zIndex: TOAST_Z_INDEX }}
            />
          </NotificacionesProvider>
        </NotificationProvider>
        <ServiceWorkerRegister />
        {/* Modales propios para instalar la app y activar notificaciones */}
        <AvisosApp />
      </body>
    </html>
  );
}
