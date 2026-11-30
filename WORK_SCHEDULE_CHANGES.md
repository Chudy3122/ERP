# Zmiana dziennego wymiaru pracy

Zmiana godzin w szczegolach pracownika lub etatu w Nieobecnosci -> Zarzadzanie
korzysta ze wspolnej transakcji backendowej. Dotyczy takze starszego endpointu
edycji profilu pracownika.

## Zasada przeliczenia

- Zmiana obowiazuje od dnia zapisu wedlug strefy Europe/Warsaw, nie od poczatku roku.
- Historia trafia do `work_schedule_changes`. Przed pierwsza zmiana stosowany jest
  zapisany poprzedni wymiar. Nie odtwarzamy nieznanej historii sprzed wdrozenia.
- Roczny limit, zaleglosci i reczne wykorzystanie zachowuja liczbe godzin:
  `nowe dni = stare dni * poprzednie godziny / nowe godziny`.
- Zapisane wnioski i wpisy czasu pracy nie sa przepisywane. Wykorzystanie urlopu
  jest liczone wedlug wymiaru obowiazujacego w dniach nieobecnosci; wnioski godzinowe
  zachowuja rzeczywista liczbe godzin. Pozniej zatwierdzony stary wniosek nadal
  wykorzystuje stary wymiar. Przyszly wniosek wykorzystuje juz nowy wymiar.
- Przyklad bez zmiany przyszlych rezerwacji: 5 dni po 7h = 35h = 4 dni i 3h po 8h.
- Praca zdalna pozostaje liczona w dniach, bez przeliczania limitu lub wykorzystania.
- Powtorny zapis tego samego wymiaru nie powoduje kolejnego przeliczenia.
- Zmiana etatu NIE ustala automatycznie nowego ustawowego rocznego uprawnienia.
  To przeliczenie jednostki obecnej puli ERP, nie kompletny kalkulator kadrowy.
  Kadry nadal moga skorygowac roczny limit oddzielnym zapisem.

## Wdrozenie

1. Wdrozyc backend i migracje `1796000000000-CreateWorkScheduleChanges`.
   Standardowy start serwera uruchamia oczekujace migracje. Migracja tworzy tylko
   nowa tabele; nie zmienia istniejacych pracownikow ani sald.
2. Wdrozyc frontend. Wykres pobiera wlasna historie z chronionego
   `GET /api/time/work-schedule`, bez dostepu do historii innych osob.
3. Dopiero w dniu faktycznej zmiany zapisac 8h lub etat `1`.
   Nie zapisujemy zmiany 30 listopada, jesli ma obowiazywac od 1 grudnia.
4. Po zapisie wlasnego profilu sesja pobiera aktualne dane. W zarzadzaniu urlopami
   ponownie pobierane sa saldo i tabela, zamiast lokalnego zgadywania nowych wartosci.

## Testy bez bazy

`cd server`:

```powershell
node --test -r ts-node/register src/services/leaveYearOpening.spec.ts src/services/leaveYearPlans.spec.ts
```

`cd client`:

```powershell
npm run test:absence-reports
```

Testy serwera uzywaja repozytoriow w pamieci i transakcji z rollbackiem.
Nie uruchamiaja migracji ani nie lacza sie z baza produkcyjna lub deweloperska.
