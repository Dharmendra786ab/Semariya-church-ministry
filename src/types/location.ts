export interface UserLocation {
  uid: string;
  fullName: string;
  avatarUrl?: string;
  role: string;
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  updatedAt: string;
}
