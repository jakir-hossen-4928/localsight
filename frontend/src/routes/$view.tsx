import { createFileRoute, notFound } from "@tanstack/react-router";
import { Dashboard, dashboardViews } from "@/components/Dashboard";

export const Route = createFileRoute("/$view")({
  loader: ({ params }) => {
    const view = dashboardViews.find(({ id }) => id === params.view);
    if (!view || view.id === "overview") throw notFound();
    return view.id;
  },
  component: ViewPage,
});

function ViewPage() {
  return <Dashboard view={Route.useLoaderData()} />;
}
