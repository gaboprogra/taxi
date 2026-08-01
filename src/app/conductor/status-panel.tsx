"use client";

import { useEffect, useRef, useState } from "react";

import { createClient } from "@/lib/supabase/client";

import type { TaxiStatus } from "@/types/taxi";

type StatusPanelProps = {
  driverId: string;
  initialStatus: TaxiStatus;
};

type BusyAction = "availability" | "location" | null;

type Coordinates = {
  latitude: number;
  longitude: number;
  accuracy: number;
};

type StatusUpdate = Partial<
  Pick<
    TaxiStatus,
    | "is_available"
    | "is_sharing_location"
    | "latitude"
    | "longitude"
    | "accuracy_meters"
    | "location_updated_at"
    | "updated_at"
  >
>;

const LOCATION_UPDATE_INTERVAL_MS = 8_000;
const SIGNIFICANT_ACCURACY_IMPROVEMENT_METERS = 15;

function getLocationErrorMessage(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return "Debes permitir el acceso a la ubicación desde el navegador.";

    case error.POSITION_UNAVAILABLE:
      return "El celular no pudo determinar tu ubicación.";

    case error.TIMEOUT:
      return "El GPS tardó demasiado en responder. Inténtalo nuevamente.";

    default:
      return "No se pudo obtener tu ubicación.";
  }
}

function getAccuracyMessage(accuracy: number): string {
  const roundedAccuracy = Math.round(accuracy);

  if (accuracy <= 20) {
    return `Ubicación muy precisa. Margen aproximado: ${roundedAccuracy} metros.`;
  }

  if (accuracy <= 50) {
    return `Ubicación precisa y compartida. Margen aproximado: ${roundedAccuracy} metros.`;
  }

  if (accuracy <= 150) {
    return `Ubicación compartida. El GPS todavía puede mejorar; margen actual: ${roundedAccuracy} metros.`;
  }

  return `Ubicación aproximada. Espera unos segundos o sal a un lugar abierto. Margen actual: ${roundedAccuracy} metros.`;
}

export default function StatusPanel({
  driverId,
  initialStatus,
}: StatusPanelProps) {
  const [supabase] = useState(() => createClient());

  const [isAvailable, setIsAvailable] = useState(initialStatus.is_available);

  /*
   * Al recargar la página, el navegador pierde el seguimiento GPS.
   * Por seguridad exigimos activarlo nuevamente.
   */
  const [isOccupied, setIsOccupied] = useState(initialStatus.is_occupied);

  const [isSharingLocation, setIsSharingLocation] = useState(
    initialStatus.is_sharing_location,
  );

  const [coordinates, setCoordinates] = useState<Coordinates | null>(
    initialStatus.latitude !== null && initialStatus.longitude !== null
      ? {
          latitude: initialStatus.latitude,

          longitude: initialStatus.longitude,

          accuracy: initialStatus.accuracy_meters ?? 0,
        }
      : null,
  );
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastLocationSentAtRef = useRef(0);
  const locationUpdateInFlightRef = useRef(false);

  /*
   * Conserva la mejor precisión recibida.
   * Un número menor significa mayor precisión.
   */
  const bestAccuracyRef = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    const channel = supabase
      .channel(`driver-status-${driverId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "taxi_status",
          filter: `driver_id=eq.${driverId}`,
        },
        (payload) => {
          const nextStatus = payload.new as TaxiStatus;

          setIsAvailable(nextStatus.is_available);

          setIsOccupied(nextStatus.is_occupied);

          setIsSharingLocation(nextStatus.is_sharing_location);

          if (nextStatus.latitude !== null && nextStatus.longitude !== null) {
            setCoordinates({
              latitude: nextStatus.latitude,

              longitude: nextStatus.longitude,

              accuracy: nextStatus.accuracy_meters ?? 0,
            });
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [driverId, supabase]);
  useEffect(() => {
    if (!initialStatus.is_sharing_location) {
      return;
    }

    /*
     * El navegador destruye el watch anterior
     * al recargar. Lo registramos nuevamente.
     */
    const timeoutId = window.setTimeout(() => {
      startSharingLocation();
    }, 100);

    return () => {
      window.clearTimeout(timeoutId);
    };

    /*
     * Solo debe ejecutarse al montar.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function clearMessages() {
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function stopBrowserLocationWatch() {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== "undefined" &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    watchIdRef.current = null;
    lastLocationSentAtRef.current = 0;
    locationUpdateInFlightRef.current = false;
    bestAccuracyRef.current = Number.POSITIVE_INFINITY;
  }

  async function updateStatus(values: StatusUpdate): Promise<boolean> {
    const { data, error } = await supabase
      .from("taxi_status")
      .update(values)
      .eq("driver_id", driverId)
      .select("driver_id")
      .single();

    if (error || !data) {
      console.error("Error updating taxi status:", error);
      setErrorMessage("No se pudo actualizar el estado del taxi.");

      return false;
    }

    return true;
  }

  async function handleAvailability() {
    clearMessages();
    setBusyAction("availability");

    const nextAvailability = !isAvailable;

    /*
     * Si estás ocupado, puedes marcar que
     * no trabajarás después de esta carrera,
     * pero seguimos mostrando tu ubicación
     * durante el viaje actual.
     */
    if (!nextAvailability && !isOccupied) {
      stopBrowserLocationWatch();
    }

    const values: StatusUpdate = {
      is_available: nextAvailability,
      updated_at: new Date().toISOString(),
    };

    /*
     * Al dejar de estar disponible,
     * también dejamos de publicar la ubicación.
     */
    if (!nextAvailability && !isOccupied) {
      values.is_sharing_location = false;
      values.latitude = null;
      values.longitude = null;
      values.accuracy_meters = null;
      values.location_updated_at = null;
    }

    const updated = await updateStatus(values);

    if (updated) {
      setIsAvailable(nextAvailability);

      if (!nextAvailability && !isOccupied) {
        setIsSharingLocation(false);
        setCoordinates(null);
      }

      setSuccessMessage(
        nextAvailability
          ? "Ahora apareces como disponible."
          : "Ahora apareces como no disponible.",
      );
    }

    setBusyAction(null);
  }

  async function savePosition(position: GeolocationPosition) {
    const nowInMilliseconds = Date.now();
    const currentAccuracy = position.coords.accuracy;

    const elapsedMilliseconds =
      nowInMilliseconds - lastLocationSentAtRef.current;

    /*
     * Normalmente enviamos una ubicación cada 8 segundos.
     * Sin embargo, si el navegador obtiene una lectura claramente
     * más precisa, la guardamos de inmediato sin esperar los 8 segundos.
     */
    const isMuchMoreAccurate =
      currentAccuracy <
      bestAccuracyRef.current - SIGNIFICANT_ACCURACY_IMPROVEMENT_METERS;

    const shouldSendPosition =
      lastLocationSentAtRef.current === 0 ||
      elapsedMilliseconds >= LOCATION_UPDATE_INTERVAL_MS ||
      isMuchMoreAccurate;

    if (!shouldSendPosition || locationUpdateInFlightRef.current) {
      return;
    }

    locationUpdateInFlightRef.current = true;
    lastLocationSentAtRef.current = nowInMilliseconds;

    const newCoordinates: Coordinates = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: currentAccuracy,
    };

    try {
      const updated = await updateStatus({
        is_sharing_location: true,
        latitude: newCoordinates.latitude,
        longitude: newCoordinates.longitude,
        accuracy_meters: newCoordinates.accuracy,
        location_updated_at: new Date(position.timestamp).toISOString(),
        updated_at: new Date().toISOString(),
      });

      if (!updated) {
        stopBrowserLocationWatch();
        setIsSharingLocation(false);

        return;
      }

      bestAccuracyRef.current = Math.min(
        bestAccuracyRef.current,
        currentAccuracy,
      );

      setCoordinates(newCoordinates);
      setIsSharingLocation(true);
      setBusyAction(null);
      setSuccessMessage(getAccuracyMessage(currentAccuracy));
    } finally {
      locationUpdateInFlightRef.current = false;
    }
  }

  function startSharingLocation() {
    clearMessages();

    if (!isAvailable && !isOccupied) {
      setErrorMessage(
        "Debes estar disponible o realizando una carrera para activar el GPS.",
      );

      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMessage("Este navegador no permite utilizar el GPS.");

      return;
    }

    if (watchIdRef.current !== null) {
      return;
    }

    setBusyAction("location");
    setSuccessMessage("Solicitando permiso para utilizar el GPS...");

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        void savePosition(position);
      },
      (locationError) => {
        stopBrowserLocationWatch();
        setBusyAction(null);
        setIsSharingLocation(false);
        setSuccessMessage(null);
        setErrorMessage(getLocationErrorMessage(locationError));
      },
      {
        enableHighAccuracy: true,
        timeout: 30_000,
        maximumAge: 0,
      },
    );

    watchIdRef.current = watchId;
  }

  async function stopSharingLocation() {
    clearMessages();
    setBusyAction("location");

    stopBrowserLocationWatch();

    const updated = await updateStatus({
      is_sharing_location: false,
      latitude: null,
      longitude: null,
      accuracy_meters: null,
      location_updated_at: null,
      updated_at: new Date().toISOString(),
    });

    if (updated) {
      setIsSharingLocation(false);
      setCoordinates(null);
      setSuccessMessage("Dejaste de compartir tu ubicación.");
    }

    setBusyAction(null);
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-5">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-500">
              Estado del servicio
            </p>

            <h2 className="mt-2 text-2xl font-bold">
              {isOccupied
                ? "Estás ocupado"
                : isAvailable
                  ? "Estás disponible"
                  : "No estás disponible"}
            </h2>

            <p className="mt-2 text-sm text-slate-400">
              Los pasajeros verán este estado desde la página principal.
            </p>
          </div>

          <div
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full ${
              isOccupied
                ? "bg-yellow-500/15"
                : isAvailable
                  ? "bg-emerald-500/15"
                  : "bg-red-500/15"
            }`}
          >
            <span
              className={`h-6 w-6 rounded-full ${
                isOccupied
                  ? "bg-yellow-400"
                  : isAvailable
                    ? "bg-emerald-400"
                    : "bg-red-400"
              }`}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleAvailability}
          disabled={busyAction !== null}
          className={`mt-6 w-full rounded-2xl px-5 py-4 text-lg font-bold transition disabled:cursor-not-allowed disabled:opacity-60 ${
            isAvailable
              ? "bg-red-500 text-white hover:bg-red-400"
              : "bg-emerald-400 text-slate-950 hover:bg-emerald-300"
          }`}
        >
          {busyAction === "availability"
            ? "Actualizando..."
            : isAvailable
              ? "Marcar como no disponible"
              : "Marcar como disponible"}
        </button>
      </section>

      <section className="rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="text-center">
          <div className="text-5xl">{isSharingLocation ? "📡" : "📍"}</div>

          <h2 className="mt-4 text-2xl font-bold">
            {isSharingLocation
              ? "Ubicación compartida"
              : "Ubicación desactivada"}
          </h2>

          <p className="mt-2 text-sm text-slate-400">
            {isSharingLocation
              ? "Tu posición se actualiza mientras mantengas abierto este panel."
              : "Tú decides exactamente cuándo mostrar tu ubicación."}
          </p>
        </div>

        {coordinates && (
          <div className="mt-5 rounded-2xl bg-slate-950 p-4">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-slate-500">Latitud</p>

                <p className="mt-1 font-semibold text-slate-200">
                  {coordinates.latitude.toFixed(6)}
                </p>
              </div>

              <div>
                <p className="text-slate-500">Longitud</p>

                <p className="mt-1 font-semibold text-slate-200">
                  {coordinates.longitude.toFixed(6)}
                </p>
              </div>
            </div>

            <p className="mt-4 text-xs text-slate-500">
              Precisión aproximada: {Math.round(coordinates.accuracy)} metros
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={
            isSharingLocation ? stopSharingLocation : startSharingLocation
          }
          disabled={
            busyAction !== null ||
            (!isAvailable && !isOccupied && !isSharingLocation)
          }
          className={`mt-6 w-full rounded-2xl px-5 py-4 font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
            isSharingLocation
              ? "border border-red-500/50 text-red-300 hover:bg-red-500/10"
              : "bg-yellow-400 text-slate-950 hover:bg-yellow-300"
          }`}
        >
          {busyAction === "location"
            ? "Procesando ubicación..."
            : isSharingLocation
              ? "Dejar de compartir ubicación"
              : "Compartir mi ubicación"}
        </button>

        {!isAvailable && (
          <p className="mt-3 text-center text-xs text-slate-500">
            Debes estar disponible para activar el GPS.
          </p>
        )}
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {successMessage && !errorMessage && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300"
        >
          {successMessage}
        </div>
      )}
    </div>
  );
}
