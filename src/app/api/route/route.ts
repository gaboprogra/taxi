import { NextRequest, NextResponse } from "next/server";

type OsrmRouteResponse = {
  code: string;
  message?: string;
  routes?: Array<{
    distance: number;
    duration: number;
    geometry: {
      coordinates: Array<[number, number]>;
      type: "LineString";
    };
  }>;
};

function isValidLatitude(value: number) {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

function isValidLongitude(value: number) {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;

  const pickupLatitude = Number(searchParams.get("pickupLatitude"));

  const pickupLongitude = Number(searchParams.get("pickupLongitude"));

  const destinationLatitude = Number(searchParams.get("destinationLatitude"));

  const destinationLongitude = Number(searchParams.get("destinationLongitude"));

  const validCoordinates =
    isValidLatitude(pickupLatitude) &&
    isValidLongitude(pickupLongitude) &&
    isValidLatitude(destinationLatitude) &&
    isValidLongitude(destinationLongitude);

  if (!validCoordinates) {
    return NextResponse.json(
      {
        error: "Las coordenadas no son válidas.",
      },
      {
        status: 400,
      },
    );
  }

  /*
   * OSRM utiliza el orden:
   * longitud,latitud
   */
  const coordinates = [
    `${pickupLongitude},${pickupLatitude}`,
    `${destinationLongitude},${destinationLatitude}`,
  ].join(";");

  const osrmUrl =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${coordinates}` +
    `?overview=full&geometries=geojson&steps=false`;

  try {
    const response = await fetch(osrmUrl, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent": "TaxiGabriel/0.1",
      },
    });

    if (!response.ok) {
      throw new Error(`OSRM responded with status ${response.status}`);
    }

    const data = (await response.json()) as OsrmRouteResponse;

    const route = data.routes?.[0];

    if (data.code !== "Ok" || !route) {
      return NextResponse.json(
        {
          error: data.message ?? "No se encontró una ruta entre los puntos.",
        },
        {
          status: 404,
        },
      );
    }

    /*
     * GeoJSON devuelve:
     * [longitud, latitud]
     *
     * Leaflet necesita:
     * [latitud, longitud]
     */
    const routeCoordinates = route.geometry.coordinates.map(
      ([longitude, latitude]) => [latitude, longitude],
    );

    return NextResponse.json({
      distanceMeters: Math.round(route.distance),
      durationSeconds: Math.round(route.duration),
      coordinates: routeCoordinates,
    });
  } catch (error) {
    console.error("Route calculation error:", error);

    return NextResponse.json(
      {
        error: "El servicio de rutas no está disponible.",
      },
      {
        status: 502,
      },
    );
  }
}
