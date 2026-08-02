export type TaxiStatus = {
  driver_id: string;

  /*
   * Interruptor manual.
   */
  is_available: boolean;

  /*
   * Se activa automáticamente
   * mientras existe una carrera aceptada.
   */
  is_occupied: boolean;

  is_sharing_location: boolean;

  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;

  active_destination_latitude: number | null;
  active_destination_longitude: number | null;

  location_updated_at: string | null;
  updated_at: string;
};

export type TaxiRequestStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "cancelled"
  | "completed";

export type TaxiRequest = {
  id: string;
  driver_id: string;

  passenger_name: string;
  passenger_phone: string;
  passenger_count: number;

  pickup_latitude: number;
  pickup_longitude: number;

  destination_latitude: number;
  destination_longitude: number;

  calculated_minimum_price: number | string;
  proposed_price: number | string;

  route_distance_meters: number | null;
  route_duration_seconds: number | null;

  route_geometry: Array<[number, number]>;

  passenger_note: string | null;

  status: TaxiRequestStatus;

  created_at: string;
  updated_at: string;
  responded_at: string | null;
  completed_at: string | null;
  is_night_fare: boolean;
  night_surcharge: number | string;
  pricing_group_factor: number | string;
};
