#!/usr/bin/env python
"""Django's command-line utility: check, migrate, makemigrations, shell."""

import os
import sys


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "slot.settings")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
