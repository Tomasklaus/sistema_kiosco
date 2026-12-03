export default function DashboardLoading() {
  return (
    <div className="flex h-full flex-col gap-3 animate-pulse">
      <div className="panel h-14 w-full" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="panel h-24" />
        <div className="panel h-24" />
        <div className="panel h-24 hidden lg:block" />
        <div className="panel h-24 hidden lg:block" />
      </div>
      <div className="panel min-h-0 flex-1" />
    </div>
  );
}
