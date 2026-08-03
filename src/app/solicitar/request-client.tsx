"use client";

import dynamic from "next/dynamic";

import { useEffect, useState, useMemo } from "react";

import type { FormEvent } from "react";

import { createClient } from "@/lib/supabase/client";

import type { MapPoint } from "./request-map";

const RequestMap = dynamic(() => import("./request-map"), {
  ssr: false,

  loading: () => (
    <div className="flex h-[420px] items-center justify-center rounded-3xl border border-slate-700 bg-slate-900 text-slate-400">
      Cargando mapa...
    </div>
  ),
});

export type PublicTaxiStatus = {
  driver_id: string;

  is_available: boolean;
  is_occupied: boolean;
  is_sharing_location: boolean;

  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;

  active_destination_latitude: number | null;
  active_destination_longitude: number | null;

  location_updated_at: string | null;
  updated_at?: string;
};
export type PublicFareSettings = {
  driver_id: string;

  minimum_fare: number;
  price_per_km: number;

  max_passengers: number;
  rounding_increment: number;

  group_factor_1: number;
  group_factor_2: number;
  group_factor_3: number;
  group_factor_4: number;

  night_start_hour: number;
  night_end_hour: number;
  night_minimum_surcharge: number;
  night_surcharge_percentage: number;
};

type RouteInformation = {
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>;
};

type SelectionMode = "pickup" | "destination";

type RequestStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "cancelled"
  | "completed";

type ActiveRequest = {
  requestId: string;
  trackingToken: string;
  status: RequestStatus;
};

type RequestStatusResult = {
  request_id: string;
  request_status: RequestStatus;
  responded_at: string | null;
  updated_at: string;
};

type RequestClientProps = {
  driverId: string;
  initialStatus: PublicTaxiStatus;
  fareSettings: PublicFareSettings;
};

const REQUEST_STORAGE_KEY = "taxi-gabriel-active-request";

function formatDistance(distanceMeters: number) {
  if (distanceMeters < 1000) {
    return `${distanceMeters} m`;
  }

  return `${(distanceMeters / 1000).toFixed(1)} km`;
}

function formatDuration(durationSeconds: number) {
  const totalMinutes = Math.max(1, Math.round(durationSeconds / 60));

  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }

  const hours = Math.floor(totalMinutes / 60);

  const minutes = totalMinutes % 60;

  return `${hours} h ${minutes} min`;
}

function isRequestStatus(value: unknown): value is RequestStatus {
  return (
    value === "pending" ||
    value === "accepted" ||
    value === "rejected" ||
    value === "cancelled" ||
    value === "completed"
  );
}

function getTrackingPresentation(status: RequestStatus) {
  switch (status) {
    case "pending":
      return {
        icon: "⏳",
        title: "Esperando respuesta",
        description:
          "La solicitud llegó al conductor. Esta pantalla se actualizará automáticamente.",
        containerClass: "border-yellow-500/30 bg-yellow-500/10",
        titleClass: "text-yellow-300",
      };

    case "accepted":
      return {
        icon: "✅",
        title: "Solicitud aceptada",
        description:
          "El conductor aceptó tu viaje. Prepárate en el punto de recogida.",
        containerClass: "border-emerald-500/30 bg-emerald-500/10",
        titleClass: "text-emerald-300",
      };

    case "rejected":
      return {
        icon: "❌",
        title: "Solicitud rechazada",
        description:
          "El conductor no pudo aceptar este viaje. Puedes realizar una nueva solicitud.",
        containerClass: "border-red-500/30 bg-red-500/10",
        titleClass: "text-red-300",
      };

    case "cancelled":
      return {
        icon: "🚫",
        title: "Solicitud cancelada",
        description: "Esta solicitud fue cancelada.",
        containerClass: "border-slate-500/30 bg-slate-500/10",
        titleClass: "text-slate-300",
      };

    case "completed":
      return {
        icon: "🏁",
        title: "Viaje completado",
        description:
          "El viaje fue marcado como completado. Gracias por utilizar el servicio.",
        containerClass: "border-blue-500/30 bg-blue-500/10",
        titleClass: "text-blue-300",
      };
  }
}
type FareCalculation = {
  minimumPrice: number;
  individualBase: number;
  groupFactor: number;
  dayTotal: number;
  nightSurcharge: number;
  isNight: boolean;
};

function getBoliviaHour() {
  const hourText = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/La_Paz",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date());

  return Number(hourText);
}

function isNightFare(settings: PublicFareSettings) {
  const currentHour = getBoliviaHour();

  const start = Number(settings.night_start_hour);

  const end = Number(settings.night_end_hour);

  if (start > end) {
    return currentHour >= start || currentHour < end;
  }

  return currentHour >= start && currentHour < end;
}

function getGroupFactor(passengerCount: number, settings: PublicFareSettings) {
  switch (passengerCount) {
    case 1:
      return Number(settings.group_factor_1);

    case 2:
      return Number(settings.group_factor_2);

    case 3:
      return Number(settings.group_factor_3);

    case 4:
    default:
      return Number(settings.group_factor_4);
  }
}

function calculateFare(
  distanceMeters: number,
  passengerCount: number,
  settings: PublicFareSettings,
): FareCalculation {
  const distanceKilometers = distanceMeters / 1000;

  const individualBase = Math.max(
    Number(settings.minimum_fare),
    distanceKilometers * Number(settings.price_per_km),
  );

  const groupFactor = getGroupFactor(passengerCount, settings);

  const dayTotal = individualBase * passengerCount * groupFactor;

  const isNight = isNightFare(settings);

  const nightSurcharge = isNight
    ? Math.max(
        Number(settings.night_minimum_surcharge),

        individualBase * Number(settings.night_surcharge_percentage),
      )
    : 0;

  const total = dayTotal + nightSurcharge;

  const increment = Number(settings.rounding_increment);

  const minimumPrice = Math.ceil(total / increment) * increment;

  return {
    minimumPrice: Number(minimumPrice.toFixed(2)),

    individualBase: Number(individualBase.toFixed(2)),

    groupFactor,
    dayTotal: Number(dayTotal.toFixed(2)),

    nightSurcharge: Number(nightSurcharge.toFixed(2)),

    isNight,
  };
}

function formatPrice(value: number) {
  return value.toFixed(2);
}

export default function RequestClient({
  driverId,
  initialStatus,
  fareSettings,
}: RequestClientProps) {
  const [supabase] = useState(() => createClient());

  const [taxiStatus, setTaxiStatus] = useState(initialStatus);

  const [pickupPosition, setPickupPosition] = useState<MapPoint | null>(null);

  const [destinationPosition, setDestinationPosition] =
    useState<MapPoint | null>(null);

  const [selectionMode, setSelectionMode] = useState<SelectionMode>("pickup");

  const [routeInformation, setRouteInformation] =
    useState<RouteInformation | null>(null);

  const [routeLoading, setRouteLoading] = useState(false);

  const [passengerName, setPassengerName] = useState("");

  const [passengerPhone, setPassengerPhone] = useState("");

  const [proposedPrice, setProposedPrice] = useState("");

  const [passengerNote, setPassengerNote] = useState("");

  const [submitting, setSubmitting] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [trackingError, setTrackingError] = useState<string | null>(null);

  const [activeRequest, setActiveRequest] = useState<ActiveRequest | null>(
    null,
  );

  const [trackingLoaded, setTrackingLoaded] = useState(false);
  const [passengerCount, setPassengerCount] = useState(1);

  const requestLocked = activeRequest !== null;

  const taxiPosition: MapPoint | null =
    taxiStatus.is_sharing_location &&
    taxiStatus.latitude !== null &&
    taxiStatus.longitude !== null
      ? {
          latitude: taxiStatus.latitude,

          longitude: taxiStatus.longitude,
        }
      : null;
  const fareCalculation = useMemo(() => {
    if (!routeInformation) {
      return null;
    }

    return calculateFare(
      routeInformation.distanceMeters,
      passengerCount,
      fareSettings,
    );
  }, [fareSettings, passengerCount, routeInformation]);

  const calculatedMinimumPrice = fareCalculation?.minimumPrice ?? null;

  /*
   * Recuperar el seguimiento después
   * de actualizar o cerrar la página.
   */
  useEffect(() => {
    /*
     * localStorage solamente existe en el navegador.
     * Ejecutamos la restauración después del montaje
     * para no alterar el render inicial.
     */
    const restoreTimeout = window.setTimeout(() => {
      const storedRequest = window.localStorage.getItem(REQUEST_STORAGE_KEY);

      if (storedRequest) {
        try {
          const parsedRequest = JSON.parse(
            storedRequest,
          ) as Partial<ActiveRequest>;

          if (
            typeof parsedRequest.requestId === "string" &&
            typeof parsedRequest.trackingToken === "string" &&
            (parsedRequest.status === "pending" ||
              parsedRequest.status === "accepted")
          ) {
            setActiveRequest({
              requestId: parsedRequest.requestId,
              trackingToken: parsedRequest.trackingToken,
              status: parsedRequest.status,
            });
          } else {
            window.localStorage.removeItem(REQUEST_STORAGE_KEY);
          }
        } catch {
          window.localStorage.removeItem(REQUEST_STORAGE_KEY);
        }
      }

      setTrackingLoaded(true);
    }, 0);

    return () => {
      window.clearTimeout(restoreTimeout);
    };
  }, []);

  /*
   * Guardar el seguimiento localmente.
   */
  useEffect(() => {
    if (!trackingLoaded) {
      return;
    }

    if (!activeRequest) {
      window.localStorage.removeItem(REQUEST_STORAGE_KEY);

      return;
    }

    window.localStorage.setItem(
      REQUEST_STORAGE_KEY,
      JSON.stringify(activeRequest),
    );
  }, [activeRequest, trackingLoaded]);

  /*
   * Escuchar disponibilidad y posición
   * del conductor.
   */
  useEffect(() => {
    const channel = supabase
      .channel(`taxi-status-${driverId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "taxi_status",
          filter: `driver_id=eq.${driverId}`,
        },
        (payload) => {
          setTaxiStatus(payload.new as PublicTaxiStatus);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [driverId, supabase]);

  /*
   * Consultar de manera segura si
   * el conductor aceptó o rechazó.
   *
   * Mientras está pendiente:
   * cada 2,5 segundos.
   *
   * Después de aceptar:
   * cada 5 segundos, para detectar
   * cuando el viaje sea completado.
   */
  useEffect(() => {
    if (!activeRequest) {
      return;
    }

    if (
      activeRequest.status === "rejected" ||
      activeRequest.status === "cancelled" ||
      activeRequest.status === "completed"
    ) {
      return;
    }

    let effectCancelled = false;
    let requestInProgress = false;

    const checkRequestStatus = async () => {
      if (requestInProgress) {
        return;
      }

      requestInProgress = true;

      const { data, error } = await supabase.rpc("get_taxi_request_status", {
        p_request_id: activeRequest.requestId,

        p_tracking_token: activeRequest.trackingToken,
      });

      requestInProgress = false;

      if (effectCancelled) {
        return;
      }

      if (error) {
        console.error("Request tracking error:", error);

        setTrackingError("No se pudo comprobar la respuesta del conductor.");

        return;
      }

      const statusRows = data as RequestStatusResult[] | null;

      const currentRequest = statusRows?.[0];

      if (!currentRequest) {
        setTrackingError(
          "No se encontró la solicitud o el código de seguimiento no es válido.",
        );

        return;
      }

      setTrackingError(null);

      const nextStatus = currentRequest.request_status;

      /*
       * Cuando la solicitud termina, se desbloquea
       * automáticamente el formulario.
       */
      if (
        nextStatus === "rejected" ||
        nextStatus === "cancelled" ||
        nextStatus === "completed" ||
        nextStatus === "accepted"
      ) {
        window.localStorage.removeItem(REQUEST_STORAGE_KEY);

        setActiveRequest(null);
        if (nextStatus === "accepted") {
          setErrorMessage(null);

          setSuccessMessage(
            "El conductor acepto la solicitud, espera a que el conductor llegue al punto de recogida que marco",
          );
        }
        if (nextStatus === "rejected") {
          setErrorMessage(
            "El conductor rechazó la solicitud. Puedes modificar los datos y solicitar nuevamente.",
          );

          setSuccessMessage(null);
        }

        if (nextStatus === "cancelled") {
          setErrorMessage(
            "La solicitud fue cancelada. Puedes realizar otra solicitud.",
          );

          setSuccessMessage(null);
        }

        if (nextStatus === "completed") {
          setErrorMessage(null);

          setSuccessMessage("Viaje completado. Ya puedes solicitar otro taxi.");

          /*
           * Limpiar únicamente los datos del viaje.
           * Conservamos nombre y teléfono.
           */
          setPickupPosition(null);
          setDestinationPosition(null);
          setRouteInformation(null);
          setProposedPrice("");
          setPassengerNote("");
          setPassengerCount(1);
          setSelectionMode("pickup");
        }

        return;
      }

      /*
       * Pendiente o aceptada:
       * continuar mostrando el seguimiento.
       */
      setActiveRequest((previousRequest) => {
        if (
          !previousRequest ||
          previousRequest.requestId !== currentRequest.request_id
        ) {
          return previousRequest;
        }

        if (previousRequest.status === nextStatus) {
          return previousRequest;
        }

        return {
          ...previousRequest,
          status: nextStatus,
        };
      });
    };

    void checkRequestStatus();

    const intervalMilliseconds =
      activeRequest.status === "pending" ? 2500 : 5000;

    const intervalId = window.setInterval(() => {
      void checkRequestStatus();
    }, intervalMilliseconds);

    return () => {
      effectCancelled = true;

      window.clearInterval(intervalId);
    };
  }, [activeRequest, supabase]);

  /*
   * Calcular ruta cuando existen
   * recogida y destino.
   */
  useEffect(() => {
    /*
     * Limpiamos la ruta en una tarea posterior para
     * evitar setState síncrono dentro del efecto.
     */
    if (!pickupPosition || !destinationPosition) {
      const clearRouteTimeout = window.setTimeout(() => {
        setRouteInformation(null);
        setRouteLoading(false);
      }, 0);

      return () => {
        window.clearTimeout(clearRouteTimeout);
      };
    }

    const abortController = new AbortController();

    const timeoutId = window.setTimeout(async () => {
      setRouteLoading(true);
      setErrorMessage(null);

      const query = new URLSearchParams({
        pickupLatitude: String(pickupPosition.latitude),

        pickupLongitude: String(pickupPosition.longitude),

        destinationLatitude: String(destinationPosition.latitude),

        destinationLongitude: String(destinationPosition.longitude),
      });

      try {
        const response = await fetch(`/api/route?${query.toString()}`, {
          signal: abortController.signal,
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error ?? "No se pudo calcular la ruta.");
        }

        const routeData = data as RouteInformation;

        setRouteInformation(routeData);

        const calculation = calculateFare(
          routeData.distanceMeters,
          passengerCount,
          fareSettings,
        );

        const minimumPrice = calculation.minimumPrice;

        setProposedPrice((currentPrice) => {
          const numericCurrentPrice = Number(currentPrice);

          if (
            !Number.isFinite(numericCurrentPrice) ||
            numericCurrentPrice < minimumPrice
          ) {
            return minimumPrice.toFixed(2);
          }

          return currentPrice;
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        console.error("Route request error:", error);

        setRouteInformation(null);

        setErrorMessage(
          error instanceof Error
            ? error.message
            : "No se pudo calcular la ruta.",
        );
      } finally {
        setRouteLoading(false);
      }
    }, 400);

    return () => {
      window.clearTimeout(timeoutId);
      abortController.abort();
    };
  }, [destinationPosition, fareSettings, passengerCount, pickupPosition]);

  function handleMapClick(point: MapPoint) {
    if (requestLocked) {
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);

    if (selectionMode === "pickup") {
      setPickupPosition(point);

      setSelectionMode("destination");

      return;
    }

    setDestinationPosition(point);
  }

  function usePassengerLocation() {
    if (requestLocked) {
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);

    if (!navigator.geolocation) {
      setErrorMessage("Tu navegador no permite utilizar el GPS.");

      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPickupPosition({
          latitude: position.coords.latitude,

          longitude: position.coords.longitude,
        });

        setSelectionMode("destination");
      },

      (locationError) => {
        if (locationError.code === locationError.PERMISSION_DENIED) {
          setErrorMessage("Debes permitir el acceso a tu ubicación.");

          return;
        }

        if (locationError.code === locationError.TIMEOUT) {
          setErrorMessage("El GPS tardó demasiado en responder.");

          return;
        }

        setErrorMessage("No se pudo obtener tu ubicación.");
      },

      {
        enableHighAccuracy: true,
        timeout: 30000,
        maximumAge: 0,
      },
    );
  }

  function clearPickup() {
    if (requestLocked) {
      return;
    }

    setPickupPosition(null);
    setRouteInformation(null);

    setSelectionMode("pickup");
  }

  function clearDestination() {
    if (requestLocked) {
      return;
    }

    setDestinationPosition(null);
    setRouteInformation(null);

    setSelectionMode("destination");
  }

  function changePassengerCount(nextCount: number) {
    const safeCount = Math.min(
      fareSettings.max_passengers,
      Math.max(1, nextCount),
    );

    setPassengerCount(safeCount);

    if (routeInformation) {
      const nextCalculation = calculateFare(
        routeInformation.distanceMeters,
        safeCount,
        fareSettings,
      );

      const nextMinimum = nextCalculation.minimumPrice;

      const currentPrice = Number(proposedPrice);

      if (!Number.isFinite(currentPrice) || currentPrice < nextMinimum) {
        setProposedPrice(nextMinimum.toFixed(2));
      }
    }
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setErrorMessage(null);
    setSuccessMessage(null);
    setTrackingError(null);
    if (passengerName.trim().length < 2 || passengerPhone.trim().length < 7) {
      setErrorMessage("Revisa tu nombre y número de teléfono.");

      return;
    }
    if (!routeInformation || calculatedMinimumPrice === null) {
      setErrorMessage("Espera a que se calcule la ruta y el precio mínimo.");

      return;
    }

    if (activeRequest) {
      setErrorMessage("Ya tienes una solicitud en seguimiento.");

      return;
    }

    if (!taxiStatus.is_available || taxiStatus.is_occupied) {
      setErrorMessage(
        taxiStatus.is_occupied
          ? "El taxi está realizando otra carrera."
          : "El conductor no está disponible.",
      );

      return;
    }

    if (!pickupPosition || !destinationPosition) {
      setErrorMessage("Debes seleccionar la recogida y el destino.");

      return;
    }

    const numericPrice = Number(proposedPrice);

    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setErrorMessage("Introduce un precio válido.");

      return;
    }
    if (numericPrice < calculatedMinimumPrice) {
      setErrorMessage(
        `El precio mínimo para este viaje es Bs ${calculatedMinimumPrice.toFixed(2)}.`,
      );

      return;
    }

    /*
     * El pasajero genera el ID y el token.
     * El token nunca se muestra públicamente.
     */
    const requestId = crypto.randomUUID();

    const trackingToken = crypto.randomUUID();

    setSubmitting(true);

    const { error } = await supabase.rpc("create_taxi_request", {
      p_request_id: requestId,

      p_tracking_token: trackingToken,

      p_driver_id: driverId,

      p_passenger_name: passengerName.trim(),

      p_passenger_phone: passengerPhone.trim(),

      p_passenger_count: passengerCount,

      p_pickup_latitude: pickupPosition.latitude,

      p_pickup_longitude: pickupPosition.longitude,

      p_destination_latitude: destinationPosition.latitude,

      p_destination_longitude: destinationPosition.longitude,

      p_proposed_price: numericPrice,

      p_route_distance_meters: routeInformation.distanceMeters,

      p_route_duration_seconds: routeInformation.durationSeconds,

      p_route_geometry: routeInformation.coordinates,

      p_passenger_note: passengerNote.trim() || null,
    });

    setSubmitting(false);

    if (error) {
      console.error("Taxi request insert error:", error);

      setErrorMessage(
        "No se pudo enviar la solicitud. Comprueba que el taxi continúe disponible.",
      );

      return;
    }

    setActiveRequest({
      requestId,
      trackingToken,
      status: "pending",
    });

    setSuccessMessage("Solicitud enviada correctamente.");
  }

  const trackingPresentation = activeRequest
    ? getTrackingPresentation(activeRequest.status)
    : null;

  const taxiReservedForPassenger = activeRequest?.status === "accepted";

  return (
    <div className="space-y-6">
      {activeRequest && trackingPresentation && (
        <section
          className={`rounded-3xl border p-6 ${trackingPresentation.containerClass}`}
        >
          <div className="text-center">
            <div className="text-5xl">{trackingPresentation.icon}</div>

            <h2
              className={`mt-4 text-2xl font-bold ${trackingPresentation.titleClass}`}
            >
              {trackingPresentation.title}
            </h2>

            <p className="mt-2 text-sm text-slate-300">
              {trackingPresentation.description}
            </p>
          </div>

          {activeRequest.status === "pending" && (
            <div className="mt-5 flex items-center justify-center gap-3 rounded-2xl bg-slate-950/50 px-4 py-3">
              <span className="h-3 w-3 animate-pulse rounded-full bg-yellow-400" />

              <p className="text-sm font-semibold text-yellow-200">
                Comprobando respuesta...
              </p>
            </div>
          )}

          {trackingError && (
            <div
              role="alert"
              className="mt-5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
            >
              {trackingError}
            </div>
          )}
        </section>
      )}

      <div
        className={`rounded-2xl border px-4 py-3 ${
          taxiReservedForPassenger
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            : taxiStatus.is_available
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
        }`}
      >
        <div className="flex items-center gap-3">
          <span
            className={`h-3 w-3 rounded-full ${
              taxiReservedForPassenger || taxiStatus.is_available
                ? "bg-emerald-400"
                : "bg-red-400"
            }`}
          />

          <p className="font-semibold">
            {taxiReservedForPassenger
              ? "El taxi fue reservado para tu viaje"
              : taxiStatus.is_available
                ? "El taxi está disponible"
                : "El taxi dejó de estar disponible"}
          </p>
        </div>
      </div>

      {!taxiPosition &&
        taxiStatus.is_available &&
        !taxiReservedForPassenger && (
          <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
            El conductor está disponible, pero no está compartiendo su
            ubicación.
          </div>
        )}

      <section className="rounded-3xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4">
          <h2 className="text-xl font-bold">Marca tu viaje</h2>

          <p className="mt-1 text-sm text-slate-400">
            Selecciona primero la recogida y luego el destino.
          </p>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={requestLocked}
            onClick={() => setSelectionMode("pickup")}
            className={`rounded-2xl px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              selectionMode === "pickup"
                ? "bg-emerald-400 text-slate-950"
                : "bg-slate-800 text-slate-300"
            }`}
          >
            📍 Marcar recogida
          </button>

          <button
            type="button"
            disabled={requestLocked}
            onClick={() => setSelectionMode("destination")}
            className={`rounded-2xl px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              selectionMode === "destination"
                ? "bg-red-400 text-slate-950"
                : "bg-slate-800 text-slate-300"
            }`}
          >
            🏁 Marcar destino
          </button>
        </div>

        <RequestMap
          taxiPosition={taxiPosition}
          pickupPosition={pickupPosition}
          destinationPosition={destinationPosition}
          routeCoordinates={routeInformation?.coordinates ?? []}
          selectionMode={selectionMode}
          onMapClick={handleMapClick}
        />

        <button
          type="button"
          disabled={requestLocked}
          onClick={usePassengerLocation}
          className="mt-4 w-full rounded-2xl border border-yellow-400/50 px-4 py-3 font-semibold text-yellow-300 transition hover:bg-yellow-400/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          📡 Usar mi ubicación como recogida
        </button>

        <div className="mt-4 space-y-3">
          <div className="rounded-2xl bg-slate-950 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  Recogida
                </p>

                <p className="mt-1 text-sm text-slate-300">
                  {pickupPosition
                    ? `${pickupPosition.latitude.toFixed(6)}, ${pickupPosition.longitude.toFixed(6)}`
                    : "Todavía no seleccionada"}
                </p>
              </div>

              {pickupPosition && !requestLocked && (
                <button
                  type="button"
                  onClick={clearPickup}
                  className="text-sm text-red-300"
                >
                  Borrar
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-950 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-red-400">
                  Destino
                </p>

                <p className="mt-1 text-sm text-slate-300">
                  {destinationPosition
                    ? `${destinationPosition.latitude.toFixed(6)}, ${destinationPosition.longitude.toFixed(6)}`
                    : "Todavía no seleccionado"}
                </p>
              </div>

              {destinationPosition && !requestLocked && (
                <button
                  type="button"
                  onClick={clearDestination}
                  className="text-sm text-red-300"
                >
                  Borrar
                </button>
              )}
            </div>
          </div>
        </div>

        {routeLoading && (
          <p className="mt-4 text-center text-sm text-yellow-300">
            Calculando ruta...
          </p>
        )}

        {routeInformation && !routeLoading && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-slate-950 p-4 text-center">
                <p className="text-sm text-slate-500">Distancia</p>

                <p className="mt-1 text-xl font-bold">
                  {formatDistance(routeInformation.distanceMeters)}
                </p>
              </div>

              <div className="rounded-2xl bg-slate-950 p-4 text-center">
                <p className="text-sm text-slate-500">Duración</p>

                <p className="mt-1 text-xl font-bold">
                  {formatDuration(routeInformation.durationSeconds)}
                </p>
              </div>
            </div>

            {fareCalculation && calculatedMinimumPrice !== null && (
              <div className="mt-4 rounded-2xl border border-yellow-500/30 bg-yellow-500/10 p-4">
                <h3 className="font-bold text-yellow-300">
                  Precio mínimo calculado
                </h3>

                <div className="mt-4 space-y-3 text-sm">
                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Distancia recorrida</span>

                    <span className="font-semibold">
                      {(routeInformation.distanceMeters / 1000).toFixed(1)} km
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Tarifa por kilómetro</span>

                    <span className="font-semibold">
                      Bs {formatPrice(Number(fareSettings.price_per_km))}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Tarifa individual base</span>

                    <span className="font-semibold">
                      Bs {formatPrice(fareCalculation.individualBase)}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Cantidad de pasajeros</span>

                    <span className="font-semibold">{passengerCount}</span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Factor grupal aplicado</span>

                    <span className="font-semibold">
                      {(fareCalculation.groupFactor * 100).toFixed(0)}%
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Total diurno</span>

                    <span className="font-semibold">
                      Bs {formatPrice(fareCalculation.dayTotal)}
                    </span>
                  </div>

                  {fareCalculation.isNight && (
                    <div className="flex justify-between gap-4 border-t border-yellow-500/20 pt-3">
                      <span className="text-yellow-200">
                        🌙 Recargo nocturno
                      </span>

                      <span className="font-semibold text-yellow-300">
                        Bs {formatPrice(fareCalculation.nightSurcharge)}
                      </span>
                    </div>
                  )}

                  <div className="border-t border-yellow-500/20 pt-3">
                    <div className="flex items-center justify-between gap-4">
                      <span className="font-semibold text-yellow-200">
                        Mínimo permitido
                      </span>

                      <span className="text-2xl font-bold text-yellow-300">
                        Bs {formatPrice(calculatedMinimumPrice)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <form
        onSubmit={submitRequest}
        className="rounded-3xl border border-slate-800 bg-slate-900 p-5"
      >
        <h2 className="text-xl font-bold">Tus datos</h2>

        <p className="mt-1 text-sm text-slate-400">
          El conductor utilizará estos datos para identificar tu solicitud.
        </p>

        <div className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="passenger-name"
              className="mb-2 block text-sm font-semibold text-slate-300"
            >
              Nombre
            </label>

            <input
              id="passenger-name"
              value={passengerName}
              disabled={requestLocked}
              onChange={(event) => setPassengerName(event.target.value)}
              maxLength={80}
              required
              placeholder="Tu nombre"
              className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="passenger-phone"
              className="mb-2 block text-sm font-semibold text-slate-300"
            >
              Teléfono o WhatsApp
            </label>

            <input
              id="passenger-phone"
              value={passengerPhone}
              disabled={requestLocked}
              onChange={(event) => setPassengerPhone(event.target.value)}
              type="tel"
              maxLength={25}
              required
              placeholder="Ejemplo: 7XXXXXXX"
              className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
          <div>
            <label className="mb-2 block text-sm font-semibold text-slate-300">
              Cantidad de pasajeros
            </label>

            <div className="flex items-center justify-between rounded-2xl border border-slate-700 bg-slate-950 p-3">
              <button
                type="button"
                disabled={requestLocked || passengerCount <= 1}
                onClick={() => changePassengerCount(passengerCount - 1)}
                className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-2xl font-bold transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-30"
              >
                −
              </button>

              <div className="text-center">
                <p className="text-3xl font-bold text-white">
                  {passengerCount}
                </p>

                <p className="text-xs text-slate-500">
                  {passengerCount === 1 ? "persona" : "personas"}
                </p>
              </div>

              <button
                type="button"
                disabled={
                  requestLocked || passengerCount >= fareSettings.max_passengers
                }
                onClick={() => changePassengerCount(passengerCount + 1)}
                className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-2xl font-bold transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-30"
              >
                +
              </button>
            </div>

            <p className="mt-2 text-center text-xs text-slate-500">
              Capacidad máxima: {fareSettings.max_passengers} pasajeros
            </p>
          </div>

          <div>
            <label
              htmlFor="proposed-price"
              className="mb-2 block text-sm font-semibold text-slate-300"
            >
              Precio propuesto
            </label>

            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-yellow-400">
                Bs
              </span>

              <input
                id="proposed-price"
                value={proposedPrice}
                disabled={requestLocked}
                onChange={(event) => setProposedPrice(event.target.value)}
                type="number"
                min={calculatedMinimumPrice ?? fareSettings.minimum_fare}
                step="0.50"
                required
                placeholder="15"
                className="w-full rounded-2xl border border-slate-700 bg-slate-950 py-3 pl-12 pr-4 text-white outline-none focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>
            {calculatedMinimumPrice !== null && (
              <p className="mt-2 text-xs text-slate-500">
                Puedes ofrecer más, pero no menos de Bs{" "}
                {formatPrice(calculatedMinimumPrice)}.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="passenger-note"
              className="mb-2 block text-sm font-semibold text-slate-300"
            >
              Nota opcional
            </label>

            <textarea
              id="passenger-note"
              value={passengerNote}
              disabled={requestLocked}
              onChange={(event) => setPassengerNote(event.target.value)}
              maxLength={300}
              rows={3}
              placeholder="Ejemplo: estoy en la puerta principal"
              className="w-full resize-none rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {errorMessage}
          </div>
        )}

        {successMessage && !errorMessage && (
          <div
            role="status"
            className="mt-5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300"
          >
            {successMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={
            submitting ||
            routeLoading ||
            requestLocked ||
            !taxiStatus.is_available ||
            taxiStatus.is_occupied ||
            !pickupPosition ||
            !destinationPosition ||
            !routeInformation ||
            calculatedMinimumPrice === null
          }
          className="mt-5 w-full rounded-2xl bg-yellow-400 px-5 py-4 text-lg font-bold text-slate-950 transition hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting
            ? "Enviando solicitud..."
            : requestLocked
              ? "Solicitud enviada"
              : "Solicitar taxi"}
        </button>
      </form>
    </div>
  );
}
