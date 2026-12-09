from django.http import HttpResponse


def healthz(request):
    """Forge waits for GET /healthz to return 200 before it runs any test."""
    return HttpResponse("ok", content_type="text/plain")
