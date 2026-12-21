Feature: Work with the board

  @UC-KANBAN-1
  Scenario: Read the epic
    Given the whole epic is selected
    When I open the board
    Then I see tracker columns, review details and the age cutoff

  @UC-KANBAN-2
  Scenario: Focus on documentation
    Given only Docs is picked
    When I open the board
    Then only the documentation issue and merge request appear

  @UC-KANBAN-3
  Scenario: Move locally
    Given the whole epic is selected
    When I move issue 1 right with Alt and the arrow
    Then the board announces the local move and Put back restores To do

  @UC-KANBAN-4
  Scenario: Follow an issue
    Given the whole epic is selected
    When I press Enter on issue 1
    Then the canvas receives its GitHub address

  @UC-KANBAN-5
  Scenario: Switch columns on a narrow board
    Given the whole epic is selected
    When I choose In review at 320 pixels
    Then only the review column is visible

  @UC-KANBAN-6
  Scenario: Fold finished work
    Given the whole epic is selected
    When I choose Compact and hide Done
    Then compact is remembered and Show Done is offered

  @UC-KANBAN-7
  Scenario: Order work
    Given the whole epic is selected
    When I move issue 8 up with Alt and the arrow
    Then issue 8 comes before issue 6 in Done
