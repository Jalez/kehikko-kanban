Feature: Manage the board

  @UC-KANBAN-8
  Scenario: Set project preferences
    Given the board shows To do and keeps two weeks
    When I hide To do and keep three days
    Then reopening settings shows both choices

  @UC-KANBAN-9
  Scenario: Delegate a move
    Given the agent finds issue 1 without a page
    When Scout moves it to review
    Then the next board reading credits Scout and the tracker stays unchanged
