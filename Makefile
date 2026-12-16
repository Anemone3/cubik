.PHONY: up restart down clean

up:
	docker compose up -d --build

restart:
	docker compose down
	docker compose up -d --build

down:
	docker compose down

clean:
	docker compose down --volumes --remove-orphans
