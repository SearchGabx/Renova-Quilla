import Loading from "@quilla-design/ui/Loading";
import Text from "@quilla-design/ui/Text";

export default function DashboardLoading() {
  return (
    <div className="panel stack items-center py-page" role="status">
      <Loading size="md" />
      <Text variant="body-md" tone="muted">
        Cargando el panel…
      </Text>
    </div>
  );
}
