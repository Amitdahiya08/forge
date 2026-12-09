from django.urls import path, register_converter

from slot import views
from slot.api import IdConverter

register_converter(IdConverter, "id")

urlpatterns = [
    path("healthz", views.healthz),
    path("slots", views.slots),
    path("slots/<id:slot_id>", views.slot),
    path("slots/<id:slot_id>/bookings", views.slot_bookings),
    path("slots/<id:slot_id>/holds", views.slot_holds),
    path("holds/<id:hold_id>", views.hold),
    path("holds/<id:hold_id>/confirm", views.hold_confirm),
    path("holds/<id:hold_id>/payments", views.hold_payments),
    path("payments/<id:payment_id>", views.payment),
    path("webhooks/payments", views.webhooks),
    path("admin/reconcile", views.admin_reconcile),
]
