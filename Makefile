.PHONY: up restart down clean

# The operating system of this machine. The Root runs in a Linux container and
# cannot tell, so it is passed in.
UNAME := $(shell uname -s)
ifeq ($(UNAME),Linux)
export CUBIK_HOST_OS ?= linux
else ifeq ($(UNAME),Darwin)
export CUBIK_HOST_OS ?= macos
else
export CUBIK_HOST_OS ?= windows
endif

# Space containers are created by the Root, not by Compose, so Compose does not
# stop or remove them.
CUBIK_SPACES_NETWORK ?= cubik-spaces
SPACES = docker ps -aq --filter label=dev.cubik.space.network=$(CUBIK_SPACES_NETWORK)

up:
	docker compose up -d --build

restart: down up

# The Root starts its Spaces again on the next `up`.
down:
	$(SPACES) | xargs -r docker stop
	docker compose down

# Removes containers and Cubik's own data. The folders of the Spaces and the
# files in them stay on the disk.
clean:
	$(SPACES) | xargs -r docker rm -f
	docker compose down --volumes --remove-orphans
