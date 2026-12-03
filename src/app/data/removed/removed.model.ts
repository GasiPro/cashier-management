export interface RemovedUser {
  id: string;
  username: string;
}
export interface RemovedItem {
  id: string;
  label: string;
}
export interface RemovedLinks {
  users: RemovedUser[];
  items: RemovedItem[];
}