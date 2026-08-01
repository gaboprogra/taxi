"use client";

import { useEffect } from "react";

import L from "leaflet";

import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";

export type MapPoint = {
  latitude: number;
  longitude: number;
};

type SelectionMode = "pickup" | "destination";

type RequestMapProps = {
  taxiPosition: MapPoint | null;
  pickupPosition: MapPoint | null;
  destinationPosition: MapPoint | null;
  routeCoordinates: Array<[number, number]>;
  selectionMode: SelectionMode;
  onMapClick: (point: MapPoint) => void;
};

const POTOSI_CENTER: [number, number] = [-19.5836, -65.7531];

const taxiIcon = L.divIcon({
  className: "",
  html: `
    <div style="
      display:flex;
      align-items:center;
      justify-content:center;
      width:46px;
      height:46px;
      border-radius:50%;
      background:#facc15;
      border:3px solid #0f172a;
      box-shadow:0 4px 12px rgba(0,0,0,.4);
      font-size:25px;
    ">
      🚕
    </div>
  `,
  iconSize: [46, 46],
  iconAnchor: [23, 23],
});

const pickupIcon = L.divIcon({
  className: "",
  html: `
    <div style="
      display:flex;
      align-items:center;
      justify-content:center;
      width:38px;
      height:38px;
      border-radius:50%;
      background:#34d399;
      border:3px solid white;
      box-shadow:0 4px 12px rgba(0,0,0,.4);
      font-size:19px;
    ">
      📍
    </div>
  `,
  iconSize: [38, 38],
  iconAnchor: [19, 38],
});

const destinationIcon = L.divIcon({
  className: "",
  html: `
    <div style="
      display:flex;
      align-items:center;
      justify-content:center;
      width:38px;
      height:38px;
      border-radius:50%;
      background:#f87171;
      border:3px solid white;
      box-shadow:0 4px 12px rgba(0,0,0,.4);
      font-size:19px;
    ">
      🏁
    </div>
  `,
  iconSize: [38, 38],
  iconAnchor: [19, 38],
});

function MapClickHandler({
  onMapClick,
}: {
  onMapClick: (point: MapPoint) => void;
}) {
  useMapEvents({
    click(event) {
      onMapClick({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
      });
    },
  });

  return null;
}

function UpdateMapView({
  taxiPosition,
  pickupPosition,
  destinationPosition,
  routeCoordinates,
}: Omit<RequestMapProps, "selectionMode" | "onMapClick">) {
  const map = useMap();

  useEffect(() => {
    if (routeCoordinates.length > 1) {
      map.fitBounds(routeCoordinates, {
        padding: [35, 35],
      });

      return;
    }

    const availablePoints = [
      taxiPosition,
      pickupPosition,
      destinationPosition,
    ].filter((point): point is MapPoint => point !== null);

    if (availablePoints.length === 1) {
      const point = availablePoints[0];

      map.setView([point.latitude, point.longitude], 15);
    }
  }, [
    destinationPosition,
    map,
    pickupPosition,
    routeCoordinates,
    taxiPosition,
  ]);

  return null;
}

export default function RequestMap({
  taxiPosition,
  pickupPosition,
  destinationPosition,
  routeCoordinates,
  selectionMode,
  onMapClick,
}: RequestMapProps) {
  const initialCenter: [number, number] = taxiPosition
    ? [taxiPosition.latitude, taxiPosition.longitude]
    : POTOSI_CENTER;

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-700">
      <MapContainer
        center={initialCenter}
        zoom={14}
        scrollWheelZoom
        className="h-[420px] w-full"
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapClickHandler onMapClick={onMapClick} />

        <UpdateMapView
          taxiPosition={taxiPosition}
          pickupPosition={pickupPosition}
          destinationPosition={destinationPosition}
          routeCoordinates={routeCoordinates}
        />

        {taxiPosition && (
          <Marker
            position={[taxiPosition.latitude, taxiPosition.longitude]}
            icon={taxiIcon}
          >
            <Popup>Ubicación actual del taxi</Popup>
          </Marker>
        )}

        {pickupPosition && (
          <Marker
            position={[pickupPosition.latitude, pickupPosition.longitude]}
            icon={pickupIcon}
          >
            <Popup>Punto de recogida</Popup>
          </Marker>
        )}

        {destinationPosition && (
          <Marker
            position={[
              destinationPosition.latitude,
              destinationPosition.longitude,
            ]}
            icon={destinationIcon}
          >
            <Popup>Destino del viaje</Popup>
          </Marker>
        )}

        {routeCoordinates.length > 1 && (
          <Polyline
            positions={routeCoordinates}
            pathOptions={{
              weight: 6,
              opacity: 0.85,
            }}
          />
        )}
      </MapContainer>

      <div className="bg-slate-950 px-4 py-3 text-center text-xs text-slate-400">
        {selectionMode === "pickup"
          ? "Toca el mapa para marcar dónde deben recogerte."
          : "Toca el mapa para marcar tu destino."}
      </div>
    </div>
  );
}
