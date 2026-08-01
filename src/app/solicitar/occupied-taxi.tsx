"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { createClient } from "@/lib/supabase/client";

import type { MapPoint } from "./request-map";
import type { PublicTaxiStatus } from "./request-client";

const RequestMap = dynamic(() => import("./request-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[420px] items-center justify-center rounded-3xl border border-slate-700 bg-slate-900 text-slate-400">
      Cargando mapa...
    </div>
  ),
});

type OccupiedTaxiProps = {
  driverId: string;
  initialStatus: PublicTaxiStatus;
};

type RouteResponse = {
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>;
};

export default function OccupiedTaxi({
  driverId,
  initialStatus,
}: OccupiedTaxiProps) {
  const router = useRouter();

  const [supabase] = useState(() => createClient());

  const [status, setStatus] = useState<PublicTaxiStatus>(initialStatus);

  const [routeCoordinates, setRouteCoordinates] = useState<
    Array<[number, number]>
  >([]);

  const [routeLoading, setRouteLoading] = useState(false);

  const [routeError, setRouteError] = useState<string | null>(null);

  const taxiPosition = useMemo<MapPoint | null>(() => {
    if (
      !status.is_sharing_location ||
      status.latitude === null ||
      status.longitude === null
    ) {
      return null;
    }

    return {
      latitude: status.latitude,
      longitude: status.longitude,
    };
  }, [status.is_sharing_location, status.latitude, status.longitude]);

  const destinationPosition = useMemo<MapPoint | null>(() => {
    if (
      status.active_destination_latitude === null ||
      status.active_destination_longitude === null
    ) {
      return null;
    }

    return {
      latitude: status.active_destination_latitude,

      longitude: status.active_destination_longitude,
    };
  }, [status.active_destination_latitude, status.active_destination_longitude]);

  /*
   * Escuchar cambios de posición,
   * disponibilidad y carrera activa.
   */
  useEffect(() => {
    const channel = supabase
      .channel(`public-occupied-${driverId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "taxi_status",
          filter: `driver_id=eq.${driverId}`,
        },
        (payload) => {
          const nextStatus = payload.new as PublicTaxiStatus;

          setStatus(nextStatus);

          /*
           * Cuando se completa la carrera,
           * la página del servidor debe decidir
           * si mostrar Disponible o No disponible.
           */
          if (!nextStatus.is_occupied) {
            router.refresh();
          }
        },
      )
      .subscribe((statusValue) => {
        if (statusValue === "CHANNEL_ERROR") {
          console.error("No se pudo conectar al seguimiento en tiempo real.");
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [driverId, router, supabase]);

  /*
   * Como respaldo, consultar el estado
   * cada tres segundos.
   */
  useEffect(() => {
    const refreshStatus = async () => {
      const { data, error } = await supabase
        .from("taxi_status")
        .select(
          `
              driver_id,
              is_available,
              is_occupied,
              is_sharing_location,
              latitude,
              longitude,
              accuracy_meters,
              active_destination_latitude,
              active_destination_longitude,
              location_updated_at,
              updated_at
            `,
        )
        .eq("driver_id", driverId)
        .single();

      if (error || !data) {
        console.error("Public taxi status error:", error);

        return;
      }

      const nextStatus = data as PublicTaxiStatus;

      setStatus(nextStatus);

      if (!nextStatus.is_occupied) {
        router.refresh();
      }
    };

    const intervalId = window.setInterval(() => {
      void refreshStatus();
    }, 3000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [driverId, router, supabase]);

  /*
   * Calcular la ruta desde la posición
   * actual del taxi hasta el destino.
   */
  useEffect(() => {
    /*
     * React no recomienda actualizar estado
     * inmediatamente dentro del efecto.
     * Programamos la limpieza para el siguiente ciclo.
     */
    if (!taxiPosition || !destinationPosition) {
      const clearRouteTimeout = window.setTimeout(() => {
        setRouteCoordinates([]);
        setRouteLoading(false);
        setRouteError(null);
      }, 0);

      return () => {
        window.clearTimeout(clearRouteTimeout);
      };
    }

    const controller = new AbortController();

    const timeoutId = window.setTimeout(async () => {
      setRouteLoading(true);
      setRouteError(null);

      const query = new URLSearchParams({
        pickupLatitude: String(taxiPosition.latitude),
        pickupLongitude: String(taxiPosition.longitude),
        destinationLatitude: String(destinationPosition.latitude),
        destinationLongitude: String(destinationPosition.longitude),
      });

      try {
        const response = await fetch(`/api/route?${query.toString()}`, {
          signal: controller.signal,
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error ?? "No se pudo calcular la ruta.");
        }

        const routeData = data as RouteResponse;

        setRouteCoordinates(routeData.coordinates);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        console.error("Occupied route error:", error);

        setRouteCoordinates([]);

        setRouteError(
          error instanceof Error
            ? error.message
            : "No se pudo calcular la ruta.",
        );
      } finally {
        setRouteLoading(false);
      }
    }, 500);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [destinationPosition, taxiPosition]);

  return (
    <div className="space-y-5">
      <section className="rounded-3xl border border-yellow-500/30 bg-yellow-500/10 p-6 text-center">
        <div className="text-5xl">🚕</div>

        <h2 className="mt-4 text-2xl font-bold text-yellow-300">
          Taxi ocupado
        </h2>

        <p className="mt-2 text-sm text-slate-300">
          Actualmente estoy realizando otra carrera. Puedes ver mi ubicación y
          la zona hacia donde me dirijo para decidir si te conviene esperar.
        </p>
      </section>

      <RequestMap
        taxiPosition={taxiPosition}
        pickupPosition={null}
        destinationPosition={destinationPosition}
        routeCoordinates={routeCoordinates}
        selectionMode="destination"
        onMapClick={() => {
          /*
           * Este mapa es únicamente informativo.
           */
        }}
      />

      {routeLoading && (
        <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-center text-sm text-yellow-200">
          Actualizando el recorrido...
        </div>
      )}

      {routeError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
        >
          {routeError}
        </div>
      )}

      {!taxiPosition && (
        <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
          El taxi está ocupado, pero no está compartiendo su ubicación en este
          momento.
        </div>
      )}

      {!destinationPosition && (
        <div className="rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-400">
          No se pudo cargar el destino aproximado de la carrera actual.
        </div>
      )}

      <div className="rounded-2xl bg-slate-900 p-4 text-sm text-slate-400">
        El destino mostrado es aproximado para proteger la privacidad del
        pasajero actual.
      </div>
    </div>
  );
}
